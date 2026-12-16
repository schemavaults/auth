import "server-only";
import { REQUEST_COLUMNS, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

/**
 * Cancels the pending deletion request whose cancellation token has this
 * digest. Returns the deleted request, or null when no pending request has
 * it (unknown, already used, rotated, or the account is gone). The delete
 * is the single use: two concurrent calls cannot both succeed.
 */
export async function deleteAccountDeletionRequestByTokenHash(
  db: Db,
  cancel_token_hash: string,
): Promise<AccountDeletionRequest | null> {
  const row = await db
    .deleteFrom("account_deletion_requests")
    .where("cancel_token_hash", "=", cancel_token_hash)
    .returning(REQUEST_COLUMNS)
    .executeTakeFirst();
  return row ? toAccountDeletionRequest(row) : null;
}
