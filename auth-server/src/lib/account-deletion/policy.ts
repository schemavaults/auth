/**
 * The client-safe rules of self-service account deletion (migration
 * 00062): grace period bounds and where a request stands. Imported by the
 * server and by the account deletion page, so this module must stay free
 * of server-only imports.
 */

/** Grace period while the `account_deletion_grace_period_days` setting is unset. */
export const DEFAULT_ACCOUNT_DELETION_GRACE_PERIOD_DAYS = 14;
/** Bounds of the `account_deletion_grace_period_days` setting. */
export const MIN_ACCOUNT_DELETION_GRACE_PERIOD_DAYS = 1;
export const MAX_ACCOUNT_DELETION_GRACE_PERIOD_DAYS = 90;

/**
 * Accounts the scheduled job deletes per run; further due accounts wait for
 * the next day's run. Bounds the work done, not the requests looked at:
 * skipped (disabled or blocked) and failed requests do not count.
 */
export const MAX_ACCOUNT_DELETIONS_PER_RUN = 100;
/**
 * Due requests the scheduled job examines per run, whatever their outcome
 * (deleted, skipped, failed, cancelled meanwhile), so a run stays bounded on
 * serverless hosts even when many requests stay pending.
 */
export const MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN = 1000;
/** Due requests read per page while the job walks them. */
export const ACCOUNT_DELETION_JOB_PAGE_SIZE = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a deletion requested at `requested_at` is due (Unix epoch milliseconds). */
export function computeAccountDeletionDate(requested_at: number, grace_period_days: number): number {
  return requested_at + grace_period_days * DAY_MS;
}

/**
 * Whole days left until the deletion is due, rounded up (a deletion due in
 * one hour has one day left), and never below 0. The scheduled job runs
 * daily, so the account is deleted on or shortly after that day.
 */
export function getAccountDeletionDaysRemaining(scheduled_for: number, now: number): number {
  return Math.max(0, Math.ceil((scheduled_for - now) / DAY_MS));
}

/** Whether the grace period ended: the scheduled job may delete the account. */
export function isAccountDeletionDue(scheduled_for: number, now: number): boolean {
  return scheduled_for <= now;
}
