import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  createAccountDeletionRequest,
  getAccountDeletionRequest,
} from "@/lib/auth-db/account-deletion-requests";
import isUniqueViolation from "@/lib/auth-db/is-unique-violation";
import recordAuditEvent from "@/lib/audit-log/record-audit-event";
import {
  ACCOUNT_DELETION_REQUEST_RATE_LIMIT,
  checkRateLimit,
  extractClientIp,
  type RateLimitResult,
} from "@/lib/rate-limit";
import type { RedisCache } from "@/lib/redis";
import { getAccountDeletionBlockers } from "./blockers";
import { mintAccountDeletionCancelToken } from "./cancel-token";
import { toAccountDeletionRequestView } from "./load-account-deletion-status";
import { computeAccountDeletionDate } from "./policy";
import sendAccountDeletionScheduledEmail from "./send-account-deletion-scheduled-email";
import type { AccountDeletionBlocker, AccountDeletionRequestView } from "./types";

export type ScheduleAccountDeletionResult =
  | { kind: "already_scheduled" }
  | { kind: "blocked"; blockers: AccountDeletionBlocker[] }
  | { kind: "rate_limited"; result: RateLimitResult }
  | { kind: "scheduled"; request: AccountDeletionRequestView };

export interface ScheduleAccountDeletionOptions {
  db: Kysely<AuthDatabase>;
  redis: RedisCache;
  /** The signed-in account (its password was verified by the caller). */
  user: { uid: string; email: string; display_name?: string | null; first_name?: string | null };
  /** The `account_deletion_grace_period_days` setting. */
  grace_period_days: number;
  /** The request scheduling it: its address goes into the e-mail and the audit log. */
  request: { readonly headers: Headers };
  now?: number;
}

/**
 * Schedules the account's deletion once the caller checked the setting, the
 * account kind and the password (steps 5 to 8 of
 * `POST /api/me/account-deletion`): refuses a second request and a blocked
 * account, spends the account's e-mail budget, then stores the request,
 * records `user.account_deletion_scheduled` and e-mails the cancellation
 * link (awaited, best effort). Throws on database failures.
 */
export async function scheduleAccountDeletion({
  db,
  redis,
  user,
  grace_period_days,
  request,
  now = Date.now(),
}: ScheduleAccountDeletionOptions): Promise<ScheduleAccountDeletionResult> {
  if (await getAccountDeletionRequest(db, user.uid)) {
    return { kind: "already_scheduled" };
  }
  const blockers = await getAccountDeletionBlockers(db, user.uid);
  if (blockers.length > 0) {
    return { kind: "blocked", blockers };
  }
  // Each request sends an e-mail: bounds schedule -> cancel -> schedule loops.
  const budget = await checkRateLimit(redis.client, ACCOUNT_DELETION_REQUEST_RATE_LIMIT, { uid: user.uid });
  if (!budget.allowed) {
    return { kind: "rate_limited", result: budget };
  }

  const cancel_token = await mintAccountDeletionCancelToken();
  let created;
  try {
    created = await createAccountDeletionRequest(db, {
      uid: user.uid,
      requested_at: now,
      scheduled_for: computeAccountDeletionDate(now, grace_period_days),
      grace_period_days,
      cancel_token_hash: cancel_token.hash,
    });
  } catch (e: unknown) {
    // A concurrent request of the same account won the UNIQUE (uid).
    if (isUniqueViolation(e)) return { kind: "already_scheduled" };
    throw e;
  }

  await recordAuditEvent(db, {
    event_type: "user.account_deletion_scheduled",
    actor: { uid: user.uid, email: user.email },
    subject: { uid: user.uid, email: user.email },
    request,
    now,
    details: {
      request_id: created.request_id,
      scheduled_for: created.scheduled_for,
      grace_period_days: created.grace_period_days,
    },
  });

  const notification_sent: boolean = await sendAccountDeletionScheduledEmail({
    db,
    redis,
    user,
    request: created,
    cancel_token,
    requested_by_ip_address: extractClientIp(request),
  });
  return { kind: "scheduled", request: { ...toAccountDeletionRequestView(created), notification_sent } };
}
