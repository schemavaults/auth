import "server-only";
import { assertUid, type Db } from "./shared";

/**
 * Moves the end of the account's grace period (the test environment ends
 * it now). Returns false when the account has no pending request.
 */
export async function setAccountDeletionScheduledFor(db: Db, uid: string, scheduled_for: number): Promise<boolean> {
  assertUid(uid);
  const result = await db
    .updateTable("account_deletion_requests")
    .set({ scheduled_for })
    .where("uid", "=", uid)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}
