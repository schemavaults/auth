import "server-only";
import { toNumber, type Db } from "./shared";

export interface PendingAccountDeletionRequestCounts {
  /** Every pending request. */
  pending_total: number;
  /** Pending requests whose grace period ended by `now` (`scheduled_for <= now`). */
  overdue_total: number;
  /** Requests made during `[since, now)` that are still pending. */
  requested_in_window: number;
  /** Not yet due requests whose e-mail the mail server has not accepted. */
  not_notified: number;
}

/**
 * Counts of the pending requests, in one query. Cancelled requests and
 * deleted accounts have no row left, so nothing here counts them.
 */
export async function countPendingAccountDeletionRequests(
  db: Db,
  { since, now }: { since: number; now: number },
): Promise<PendingAccountDeletionRequestCounts> {
  const row = await db
    .selectFrom("account_deletion_requests")
    .select((eb) => [
      eb.fn.countAll<string | number>().as("pending_total"),
      eb.fn.countAll<string | number>().filterWhere("scheduled_for", "<=", now).as("overdue_total"),
      eb.fn
        .countAll<string | number>()
        .filterWhere((fb) => fb.and([fb("requested_at", ">=", since), fb("requested_at", "<", now)]))
        .as("requested_in_window"),
      eb.fn
        .countAll<string | number>()
        .filterWhere((fb) => fb.and([fb("notification_sent_at", "is", null), fb("scheduled_for", ">", now)]))
        .as("not_notified"),
    ])
    .executeTakeFirstOrThrow();
  return {
    pending_total: toNumber(row.pending_total),
    overdue_total: toNumber(row.overdue_total),
    requested_in_window: toNumber(row.requested_in_window),
    not_notified: toNumber(row.not_notified),
  };
}
