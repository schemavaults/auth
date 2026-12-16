import "server-only";
import type { Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { REQUEST_COLUMNS, toAccountDeletionRequest } from "./shared";
import type { AccountDeletionRequest } from "./types";

/**
 * Locks the request row (`SELECT ... FOR UPDATE`) for the rest of the
 * transaction and returns it when it still exists and is still due at
 * `now`; null otherwise. A cancellation that committed first wins (the row
 * is gone); one that comes later waits for the lock, then finds nothing to
 * delete because the account, and so the row, was deleted.
 */
export async function lockDueAccountDeletionRequest(
  trx: Transaction<AuthDatabase>,
  { request_id, now }: { request_id: string; now: number },
): Promise<AccountDeletionRequest | null> {
  const row = await trx
    .selectFrom("account_deletion_requests")
    .where("request_id", "=", request_id)
    .select(REQUEST_COLUMNS)
    .forUpdate()
    .executeTakeFirst();
  if (!row) return null;
  const request = toAccountDeletionRequest(row);
  return request.scheduled_for <= now ? request : null;
}
