import "server-only";
import type { Db } from "./shared";

/**
 * Records that the mail server accepted the e-mail carrying the token with
 * this digest. Nothing is marked when the request was cancelled meanwhile,
 * or its token was rotated (the accepted e-mail's link no longer works).
 * Returns whether a row was marked.
 */
export async function markAccountDeletionNotificationSent(
  db: Db,
  {
    request_id,
    cancel_token_hash,
    notification_sent_at,
  }: { request_id: string; cancel_token_hash: string; notification_sent_at: number },
): Promise<boolean> {
  const result = await db
    .updateTable("account_deletion_requests")
    .set({ notification_sent_at })
    .where("request_id", "=", request_id)
    .where("cancel_token_hash", "=", cancel_token_hash)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}
