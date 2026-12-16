import "server-only";
import { assertUid, REQUEST_COLUMNS, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

/**
 * Cancels the account's pending deletion request. Returns the deleted
 * request, or null when none was pending.
 */
export async function deleteAccountDeletionRequest(db: Db, uid: string): Promise<AccountDeletionRequest | null> {
  assertUid(uid);
  const row = await db
    .deleteFrom("account_deletion_requests")
    .where("uid", "=", uid)
    .returning(REQUEST_COLUMNS)
    .executeTakeFirst();
  return row ? toAccountDeletionRequest(row) : null;
}
