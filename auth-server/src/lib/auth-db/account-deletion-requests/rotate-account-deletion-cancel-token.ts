import "server-only";
import type { Db } from "./shared";

/**
 * Replaces the cancellation token digest of a pending request (the e-mail
 * retry and the test environment mint a new token: the old plaintext is
 * not stored). `notification_sent_at` is left as it is. Returns false
 * when the request no longer exists.
 */
export async function rotateAccountDeletionCancelToken(
  db: Db,
  { request_id, cancel_token_hash }: { request_id: string; cancel_token_hash: string },
): Promise<boolean> {
  const result = await db
    .updateTable("account_deletion_requests")
    .set({ cancel_token_hash })
    .where("request_id", "=", request_id)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}
