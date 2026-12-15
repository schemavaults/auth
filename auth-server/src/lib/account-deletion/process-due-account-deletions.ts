import "server-only";
import { getAppEnvironment, type SchemaVaultsAppEnvironment } from "@schemavaults/app-definitions";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  listDueAccountDeletionRequests,
  lockDueAccountDeletionRequest,
  type AccountDeletionRequest,
  type DueAccountDeletionCursor,
} from "@/lib/auth-db/account-deletion-requests";
import { deleteUser } from "@/lib/auth-db/users/delete-user";
import captureServerException from "@/lib/captureServerException";
import type { RedisCache } from "@/lib/redis";
import { getAccountDeletionBlockers } from "./blockers";
import {
  ACCOUNT_DELETION_JOB_PAGE_SIZE,
  MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN,
  MAX_ACCOUNT_DELETIONS_PER_RUN,
} from "./policy";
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

/** Processes one due request into `result`. Never throws: a failure is recorded and counted. */
async function processOne(
  db: Kysely<AuthDatabase>,
  request: AccountDeletionRequest,
  now: number,
  result: ProcessDueAccountDeletionsResult,
): Promise<void> {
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
 * The scheduled job of self-service account deletion: walks the due
 * requests oldest first (keyset pages on `(scheduled_for, request_id)`),
 * deletes their accounts, leaves disabled and blocked ones pending, and
 * retries the e-mails the mail server has not accepted yet. The walk stops
 * once {@link MAX_ACCOUNT_DELETIONS_PER_RUN} accounts were deleted, the due
 * requests are exhausted, or {@link MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN}
 * requests were examined. Requests that stay pending (skipped or failed) are
 * passed over by the cursor, so they cannot starve newer ones. A failed
 * deletion is recorded and counted; it never stops the run. Records no
 * audit event: the deleted account's own rows go with it.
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
  const result: ProcessDueAccountDeletionsResult = {
    deleted: [],
    skipped: [],
    failed: 0,
    notifications: { sent: 0, failed: 0 },
  };

  let examined = 0;
  let after: DueAccountDeletionCursor | undefined;
  walk: while (
    result.deleted.length < MAX_ACCOUNT_DELETIONS_PER_RUN &&
    examined < MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN
  ) {
    const page = await listDueAccountDeletionRequests(db, {
      now,
      after,
      limit: Math.min(ACCOUNT_DELETION_JOB_PAGE_SIZE, MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN - examined),
    });
    for (const request of page) {
      if (result.deleted.length >= MAX_ACCOUNT_DELETIONS_PER_RUN) break walk;
      examined += 1;
      // The cursor moves past every examined request, whatever its outcome.
      after = { scheduled_for: request.scheduled_for, request_id: request.request_id };
      await processOne(db, request, now, result);
    }
    if (page.length < ACCOUNT_DELETION_JOB_PAGE_SIZE) break;
  }

  result.notifications = await retryAccountDeletionNotifications({ db, redis, now, environment });
  return result;
}
