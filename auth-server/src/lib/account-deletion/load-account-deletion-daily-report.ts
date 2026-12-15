import "server-only";
import {
  countPendingAccountDeletionRequests,
  listPendingAccountDeletionRequests,
  type PendingAccountDeletionRequestWithAccount,
} from "@/lib/auth-db/account-deletion-requests";
import type { Db } from "./organization-memberships";
import { getAccountDeletionSkipReason } from "./skip-reason";
import type { AccountDeletionSkipReason } from "./types";

export interface AccountDeletionReportEntry {
  request_id: string;
  uid: string;
  email: string;
  requested_at: number;
  scheduled_for: number;
  grace_period_days: number;
  /** Whether the mail server accepted the e-mail carrying the cancellation link. */
  notified: boolean;
  /** Why the scheduled job leaves (or will leave) the request pending; null: it deletes the account once due. */
  hold: AccountDeletionSkipReason | null;
}

export interface AccountDeletionDailyReport {
  /** Every pending request. */
  pending_total: number;
  /** Requests made during the window that are still pending. */
  requested_in_window: number;
  /** Pending requests whose grace period is over. */
  overdue_total: number;
  /** Not yet due requests whose e-mail the mail server has not accepted. */
  not_notified: number;
  /** Not yet due, soonest first (at most `list_limit`). */
  upcoming: readonly AccountDeletionReportEntry[];
  upcoming_total: number;
  /** Grace period over, still pending; oldest first (at most `list_limit`). */
  overdue: readonly AccountDeletionReportEntry[];
}

/** The listed requests with their holds, one account after the other (the report's loaders share the pool). */
async function toReportEntries(
  db: Db,
  requests: readonly PendingAccountDeletionRequestWithAccount[],
): Promise<AccountDeletionReportEntry[]> {
  const entries: AccountDeletionReportEntry[] = [];
  for (const request of requests) {
    entries.push({
      request_id: request.request_id,
      uid: request.uid,
      email: request.email,
      requested_at: request.requested_at,
      scheduled_for: request.scheduled_for,
      grace_period_days: request.grace_period_days,
      notified: request.notification_sent_at !== null,
      hold: await getAccountDeletionSkipReason(db, { uid: request.uid, disabled: request.disabled }),
    });
  }
  return entries;
}

/**
 * The pending self-service account deletions the daily admin report shows:
 * a snapshot as of `now` (cancelled requests and deleted accounts leave no
 * row, so neither is counted), the requests made during `[since, now)`
 * that are still pending, and the listed requests with the hold the
 * scheduled job applies (or will apply) to them, by the job's own rule.
 */
export async function loadAccountDeletionDailyReport(
  db: Db,
  { since, now, list_limit }: { since: number; now: number; list_limit: number },
): Promise<AccountDeletionDailyReport> {
  const [counts, upcoming, overdue] = await Promise.all([
    countPendingAccountDeletionRequests(db, { since, now }),
    listPendingAccountDeletionRequests(db, { now, due: "upcoming", limit: list_limit }),
    listPendingAccountDeletionRequests(db, { now, due: "overdue", limit: list_limit }),
  ]);
  return {
    pending_total: counts.pending_total,
    requested_in_window: counts.requested_in_window,
    overdue_total: counts.overdue_total,
    not_notified: counts.not_notified,
    upcoming: await toReportEntries(db, upcoming),
    upcoming_total: counts.pending_total - counts.overdue_total,
    overdue: await toReportEntries(db, overdue),
  };
}
