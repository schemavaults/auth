import "server-only";
import { REQUEST_COLUMNS, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

/** Where a page of due requests resumes: just after this request in `(scheduled_for, request_id)` order. */
export interface DueAccountDeletionCursor {
  scheduled_for: number;
  request_id: string;
}

/**
 * One page of the pending requests whose grace period ended by `now`, in
 * `(scheduled_for, request_id)` order (oldest first), starting after
 * `after` when given. Pass the last request of a page as the next page's
 * `after`, so requests that stay pending (skipped or failed) are passed
 * over instead of being read again.
 */
export async function listDueAccountDeletionRequests(
  db: Db,
  { now, limit, after }: { now: number; limit: number; after?: DueAccountDeletionCursor },
): Promise<readonly AccountDeletionRequest[]> {
  let query = db
    .selectFrom("account_deletion_requests")
    .where("scheduled_for", "<=", now);
  if (after) {
    query = query.where((eb) =>
      eb.or([
        eb("scheduled_for", ">", after.scheduled_for),
        eb.and([eb("scheduled_for", "=", after.scheduled_for), eb("request_id", ">", after.request_id)]),
      ]),
    );
  }
  const rows = await query
    .select(REQUEST_COLUMNS)
    .orderBy("scheduled_for", "asc")
    .orderBy("request_id", "asc")
    .limit(limit)
    .execute();
  return rows.map(toAccountDeletionRequest);
}
