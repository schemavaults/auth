import "server-only";
import { assertUid, REQUEST_COLUMNS, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

/** The account's pending deletion request, or null when none is pending. */
export async function getAccountDeletionRequest(db: Db, uid: string): Promise<AccountDeletionRequest | null> {
  assertUid(uid);
  const row = await db
    .selectFrom("account_deletion_requests")
    .where("uid", "=", uid)
    .select(REQUEST_COLUMNS)
    .executeTakeFirst();
  return row ? toAccountDeletionRequest(row) : null;
}
