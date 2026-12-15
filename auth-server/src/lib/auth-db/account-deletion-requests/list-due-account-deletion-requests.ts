import "server-only";
import { REQUEST_COLUMNS, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

/** Pending requests whose grace period ended by `now`, oldest first. */
export async function listDueAccountDeletionRequests(
  db: Db,
  { now, limit }: { now: number; limit: number },
): Promise<readonly AccountDeletionRequest[]> {
  const rows = await db
    .selectFrom("account_deletion_requests")
    .where("scheduled_for", "<=", now)
    .select(REQUEST_COLUMNS)
    .orderBy("scheduled_for", "asc")
    .orderBy("request_id", "asc")
    .limit(limit)
    .execute();
  return rows.map(toAccountDeletionRequest);
}
