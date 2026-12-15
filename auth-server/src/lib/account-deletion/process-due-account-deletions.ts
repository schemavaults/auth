import "server-only";
import { getAppEnvironment, type SchemaVaultsAppEnvironment } from "@schemavaults/app-definitions";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  listDueAccountDeletionRequests,
  lockDueAccountDeletionRequest,
  type AccountDeletionRequest,
} from "@/lib/auth-db/account-deletion-requests";
import { deleteUser } from "@/lib/auth-db/users/delete-user";
import captureServerException from "@/lib/captureServerException";
import type { RedisCache } from "@/lib/redis";
import { getAccountDeletionBlockers } from "./blockers";
import { MAX_ACCOUNT_DELETIONS_PER_RUN } from "./policy";
import { retryAccountDeletionNotifications, type AccountDeletionNotificationResult } from "./retry-account-deletion-notifications";
import type { AccountDeletionSkipReason } from "./types";


export interface DeletedAccount {
  uid: string;
  request_id: string;
  scheduled_for: number;
  /** Organizations deleted with the account (it was their only member). */
  deleted_organizations: string[];
}

export interface SkippedAccount {
  uid: string;
  request_id: string;
  scheduled_for: number;
  reason: AccountDeletionSkipReason;
}

export interface ProcessDueAccountDeletionsResult {
  deleted: DeletedAccount[];
  skipped: SkippedAccount[];
  /** Due requests whose deletion failed (recorded to the ERRORS table); they stay pending. */
  failed: number;
  notifications: AccountDeletionNotificationResult;
}

type DueRequestOutcome =
  | { kind: "deleted"; deleted_organizations: string[] }
  | { kind: "skipped"; reason: AccountDeletionSkipReason }
  | { kind: "cancelled" };

/**
 * One due request, in one transaction: lock the request row, re-check that
 * it is still there and still due (a cancellation that committed first
 * wins; one that comes later waits for the lock and finds the row gone with
 * the account), leave it pending when the account is disabled (an
 * administrator's hold wins) or blocked, otherwise delete the account.
 */
async function processDueRequest(
  db: Kysely<AuthDatabase>,
  request: AccountDeletionRequest,
  now: number,
): Promise<DueRequestOutcome> {
  return db.transaction().execute(async (trx: Transaction<AuthDatabase>): Promise<DueRequestOutcome> => {
    const locked = await lockDueAccountDeletionRequest(trx, { request_id: request.request_id, now });
    if (!locked) return { kind: "cancelled" };

    const user = await trx.selectFrom("users").where("uid", "=", locked.uid).select(["disabled"]).executeTakeFirst();
    if (!user) return { kind: "cancelled" };
    if (user.disabled === true) return { kind: "skipped", reason: "account_disabled" };

    const [blocker] = await getAccountDeletionBlockers(trx, locked.uid);
    if (blocker) return { kind: "skipped", reason: blocker.code };

    const result = await deleteUser(trx, locked.uid);
    return { kind: "deleted", deleted_organizations: [...result.deleted_organizations] };
  });
}

/**
 * The scheduled job of self-service account deletion: deletes the accounts
 * whose grace period ended (at most {@link MAX_ACCOUNT_DELETIONS_PER_RUN},
 * oldest first), leaves disabled and blocked ones pending, and retries the
 * e-mails the mail server has not accepted yet. A failed deletion is
 * recorded and counted; it never stops the run. Records no audit event:
 * the deleted account's own rows go with it.
 */
export async function processDueAccountDeletions({
  db,
  redis,
  now = Date.now(),
  environment = getAppEnvironment(),
}: {
  db: Kysely<AuthDatabase>;
  redis: RedisCache;
  now?: number;
  environment?: SchemaVaultsAppEnvironment;
}): Promise<ProcessDueAccountDeletionsResult> {
  const due = await listDueAccountDeletionRequests(db, { now, limit: MAX_ACCOUNT_DELETIONS_PER_RUN });
  const result: ProcessDueAccountDeletionsResult = {
    deleted: [],
    skipped: [],
    failed: 0,
    notifications: { sent: 0, failed: 0 },
  };

  for (const request of due) {
    const { uid, request_id, scheduled_for } = request;
    try {
      const outcome = await processDueRequest(db, request, now);
      if (outcome.kind === "deleted") {
        console.log(
          `[processDueAccountDeletions] Deleted account '${uid}' (request '${request_id}', due ${new Date(scheduled_for).toISOString()}; deleted organizations: ${JSON.stringify(outcome.deleted_organizations)})`,
        );
        result.deleted.push({ uid, request_id, scheduled_for, deleted_organizations: outcome.deleted_organizations });
      } else if (outcome.kind === "skipped") {
        result.skipped.push({ uid, request_id, scheduled_for, reason: outcome.reason });
      }
    } catch (e: unknown) {
      result.failed += 1;
      console.error(`[processDueAccountDeletions] Failed to delete account '${uid}' (request '${request_id}'):`, e);
      await captureServerException(db, e, {
        op_name: "processDueAccountDeletions.processDueRequest",
        uid,
        context: { request_id, nonFatal: true },
      });
    }
  }

  result.notifications = await retryAccountDeletionNotifications({ db, redis, now, environment });
  return result;
}
