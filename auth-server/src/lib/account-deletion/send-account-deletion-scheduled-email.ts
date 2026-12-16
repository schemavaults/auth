import "server-only";
import {
  getAppEnvironment,
  getAuthServerUrl,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { markAccountDeletionNotificationSent } from "@/lib/auth-db/account-deletion-requests";
import captureServerException from "@/lib/captureServerException";
import getAuthServerFriendlyName from "@/lib/config/auth-server-friendly-name";
import sendEmailViaMailServer from "@/lib/mail/send-email-via-mail-server";
import sendAndLogUserEmail from "@/lib/mail/user-email-log";
import type { RedisCache } from "@/lib/redis";
import {
  ACCOUNT_DELETION_SCHEDULED_TEMPLATE_ID,
  buildAccountDeletionScheduledTemplateProps,
  getAccountDeletionRecipientName,
  getAccountDeletionScheduledSubject,
} from "./account-deletion-template-props";
import { getAccountDeletionImpact } from "./impact";
import type { AccountDeletionCancelToken } from "./cancel-token";

export interface SendAccountDeletionScheduledEmailOptions {
  db: Kysely<AuthDatabase>;
  redis: RedisCache;
  user: { uid: string; email: string; display_name?: string | null; first_name?: string | null };
  request: { request_id: string; requested_at: number; scheduled_for: number; grace_period_days: number };
  /** The request's current token: the e-mail carries it, and it is marked sent by its digest. */
  cancel_token: AccountDeletionCancelToken;
  /** The address the request came from; absent on the job's retries. */
  requested_by_ip_address?: string | null;
  environment?: SchemaVaultsAppEnvironment;
}

/**
 * E-mails the account's address that its deletion is scheduled, with the
 * "Keep my account" link, and records the request's `notification_sent_at`
 * once the mail server accepted it. Best effort: never throws, returns
 * whether the mail server accepted it; failures are recorded to the ERRORS
 * table and the scheduled job retries the e-mail. Every attempt is also
 * recorded in the user's e-mail log (USER_EMAIL_LOG).
 */
export async function sendAccountDeletionScheduledEmail({
  db,
  redis,
  user,
  request,
  cancel_token,
  requested_by_ip_address,
  environment = getAppEnvironment(),
}: SendAccountDeletionScheduledEmailOptions): Promise<boolean> {
  try {
    await sendAndLogUserEmail({
      db,
      email_type: "account_deletion_scheduled",
      source: "user_request",
      recipient: user.email,
      uid: user.uid,
      send: async (): Promise<void> => {
        const product_name: string = getAuthServerFriendlyName();
        const impact = await getAccountDeletionImpact(db, user.uid);
        await sendEmailViaMailServer(
          {
            to: user.email,
            subject: getAccountDeletionScheduledSubject(product_name),
            message: {
              template_id: ACCOUNT_DELETION_SCHEDULED_TEMPLATE_ID,
              template_props: {
                ...buildAccountDeletionScheduledTemplateProps({
                  auth_server_url: getAuthServerUrl(environment),
                  cancel_token: cancel_token.token,
                  request,
                  account_email: user.email,
                  recipient_name: getAccountDeletionRecipientName(user),
                  requested_by_ip_address,
                  impact,
                  product_name,
                  now: Date.now(),
                }),
              },
            },
          },
          db,
          redis,
          environment,
        );
      },
    });
  } catch (e: unknown) {
    console.warn(`[sendAccountDeletionScheduledEmail] Failed to e-mail ${user.email} about request '${request.request_id}':`, e);
    await captureServerException(db, e, {
      op_name: "sendAccountDeletionScheduledEmail",
      uid: user.uid,
      context: { request_id: request.request_id, nonFatal: true },
    });
    return false;
  }

  try {
    await markAccountDeletionNotificationSent(db, {
      request_id: request.request_id,
      cancel_token_hash: cancel_token.hash,
      notification_sent_at: Date.now(),
    });
  } catch (e: unknown) {
    // The e-mail went out; at worst the job sends it again with a new link.
    await captureServerException(db, e, {
      op_name: "sendAccountDeletionScheduledEmail.markAccountDeletionNotificationSent",
      uid: user.uid,
      context: { request_id: request.request_id, nonFatal: true },
    });
  }
  return true;
}

export default sendAccountDeletionScheduledEmail;
