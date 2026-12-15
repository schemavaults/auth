import "server-only";
import type { SchemaVaultsAppEnvironment } from "@schemavaults/app-definitions";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  listAccountDeletionRequestsAwaitingNotification,
  rotateAccountDeletionCancelToken,
  type AccountDeletionRequestAwaitingNotification,
} from "@/lib/auth-db/account-deletion-requests";
import captureServerException from "@/lib/captureServerException";
import mailServerConfigured from "@/lib/config/mail-server-configured";
import type { RedisCache } from "@/lib/redis";
import { mintAccountDeletionCancelToken } from "./cancel-token";
import sendAccountDeletionScheduledEmail from "./send-account-deletion-scheduled-email";

/** E-mails retried per run. */
export const MAX_ACCOUNT_DELETION_NOTIFICATIONS_PER_RUN = 100;
/** E-mails sent at once. */
const NOTIFICATION_CONCURRENCY = 5;

export interface AccountDeletionNotificationResult {
  sent: number;
  failed: number;
}

/** Whether a mail server is configured; false (nothing to retry with) when the setting cannot be read. */
async function isMailServerConfigured(db: Kysely<AuthDatabase>, redis: RedisCache): Promise<boolean> {
  try {
    return await mailServerConfigured(db, redis.client);
  } catch (e: unknown) {
    await captureServerException(db, e, {
      op_name: "retryAccountDeletionNotifications.mailServerConfigured",
      context: { nonFatal: true },
    });
    return false;
  }
}

/**
 * Sends the `account-deletion-scheduled` e-mail again for pending, not yet
 * due requests the mail server has not accepted. The plaintext token of the
 * first e-mail is not stored, so each retry rotates it: only the newest
 * e-mail's link works. Skipped entirely, silently, while no mail server is
 * configured (every send would fail the same way). Never throws.
 */
export async function retryAccountDeletionNotifications({
  db,
  redis,
  now,
  environment,
}: {
  db: Kysely<AuthDatabase>;
  redis: RedisCache;
  now: number;
  environment: SchemaVaultsAppEnvironment;
}): Promise<AccountDeletionNotificationResult> {
  const result: AccountDeletionNotificationResult = { sent: 0, failed: 0 };
  if (!(await isMailServerConfigured(db, redis))) return result;

  let pending: readonly AccountDeletionRequestAwaitingNotification[];
  try {
    pending = await listAccountDeletionRequestsAwaitingNotification(db, {
      now,
      limit: MAX_ACCOUNT_DELETION_NOTIFICATIONS_PER_RUN,
    });
  } catch (e: unknown) {
    await captureServerException(db, e, {
      op_name: "retryAccountDeletionNotifications.listAccountDeletionRequestsAwaitingNotification",
      context: { nonFatal: true },
    });
    return result;
  }

  const queue = [...pending];
  async function worker(): Promise<void> {
    for (let request = queue.shift(); request; request = queue.shift()) {
      try {
        const cancel_token = await mintAccountDeletionCancelToken();
        const rotated: boolean = await rotateAccountDeletionCancelToken(db, {
          request_id: request.request_id,
          cancel_token_hash: cancel_token.hash,
        });
        // Cancelled (or the account deleted) since it was listed.
        if (!rotated) continue;
        const sent: boolean = await sendAccountDeletionScheduledEmail({
          db,
          redis,
          user: request,
          request,
          cancel_token,
          environment,
        });
        if (sent) result.sent += 1;
        else result.failed += 1;
      } catch (e: unknown) {
        result.failed += 1;
        await captureServerException(db, e, {
          op_name: "retryAccountDeletionNotifications.rotateAccountDeletionCancelToken",
          uid: request.uid,
          context: { request_id: request.request_id, nonFatal: true },
        });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(NOTIFICATION_CONCURRENCY, queue.length) }, () => worker()));
  return result;
}
