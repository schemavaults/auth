import "server-only";
import { REQUEST_COLUMNS, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

/** A pending request with its account's address and whether the account is disabled. */
export interface PendingAccountDeletionRequestWithAccount extends AccountDeletionRequest {
  email: string;
  disabled: boolean;
}

/**
 * Pending requests in `(scheduled_for, request_id)` order (soonest or
 * oldest first), at most `limit` of them: `"upcoming"` the ones not yet due
 * at `now`, `"overdue"` the ones whose grace period ended by `now`.
 */
export async function listPendingAccountDeletionRequests(
  db: Db,
  { now, due, limit }: { now: number; due: "upcoming" | "overdue"; limit: number },
): Promise<readonly PendingAccountDeletionRequestWithAccount[]> {
  const rows = await db
    .selectFrom("account_deletion_requests as r")
    .innerJoin("users as u", "u.uid", "r.uid")
    .where("r.scheduled_for", due === "upcoming" ? ">" : "<=", now)
    .select(REQUEST_COLUMNS.map((column) => `r.${column}` as const))
    .select(["u.email", "u.disabled"])
    .orderBy("r.scheduled_for", "asc")
    .orderBy("r.request_id", "asc")
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    ...toAccountDeletionRequest(row),
    email: row.email,
    disabled: row.disabled === true,
  }));
}
