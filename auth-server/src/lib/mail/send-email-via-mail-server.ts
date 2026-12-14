import "server-only";
import {
  getAppEnvironment,
  SchemaVaultsAppEnvironment,
  type SchemaVaultsApiServerDomainRef,
} from "@schemavaults/app-definitions";
import getAuthServerAppId from "@/lib/config/auth-server-app-id";
import { createSendEmailRequestBodySchema, type SendEmailRequestBody } from "@schemavaults/send-email"
import spoofSuperuserAccessToken from "@/lib/spoofSuperuserAccessToken";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import shouldEnableDebug from "@/lib/should-enable-debug";
import type { AccessToken } from "@schemavaults/auth-common";
import resolveMailServerUrl from "./resolve-mail-server-url";
import type { RedisCache } from "@/lib/redis";
import resolveMailServerId from "./resolve-mail-server-id";
import getAuthServerEmailFromAddress from "@/lib/config/email-from-address";
import { MAIL_SERVER_SEND_SCOPE } from "./mail-server-send-scope";
import {
  MailServerSendError,
  parseMailServerErrorEnvelope,
} from "@/lib/error/MailServerSendError";

const sendEmailRequestBodySchema = createSendEmailRequestBodySchema(true);

/**
 * @description Send a raw email plaintext/html message (or use a template ID from @schemavaults/mail-server).
 * This will spoof a superuser access token to convince the mail-server that we're allowed to send emails.
 * The token carries the mail server's `mail:send` API scope ({@link MAIL_SERVER_SEND_SCOPE}), which
 * `/api/send` requires of every access token, administrators' included.
 *
 * Every failure is logged here, at the one place all outbound mail goes
 * through, before it is thrown: most callers (verification, password reset,
 * invitation emails) only record the thrown error in the ERRORS table, so
 * without this line a mail-server outage leaves no trace in the server log.
 * A non-2xx answer throws a {@link MailServerSendError} carrying the status
 * and the mail server's error code (`token_revoked`, `validation_error`, ...).
 *
 * @param email_options Object defining the email to be sent. E.g. to, from, message/template ID
 * @params db We need access to the database to load jwt keys to spoof an access token for the mail-server audience.
 * @returns A promise resolving if the message is sent successfully
 * @throws MailServerSendError when the mail server refuses the email
 */
export async function sendEmailViaMailServer(
  email_options: SendEmailRequestBody,
  db: Kysely<AuthDatabase>,
  redis: RedisCache,
  environment: SchemaVaultsAppEnvironment = getAppEnvironment()
): Promise<void> {
  const debug: boolean = shouldEnableDebug(environment);

  const mail_api_server_id: string = await resolveMailServerId(db, redis);
  if (typeof mail_api_server_id !== 'string') {
    throw new TypeError("Expected result of resolveMailServerId to be a string!")
  }

  const mail_server_url: string = await resolveMailServerUrl(db, mail_api_server_id, environment);

  // White-label sender identity: default the "from" address to the
  // configured SCHEMAVAULTS_AUTH_SERVER_EMAIL_FROM_ADDRESS when the caller
  // didn't specify one. Left unset, the mail-server applies its own default.
  if (typeof email_options.from !== 'string' || email_options.from.length === 0) {
    const configured_from_address: string | undefined = getAuthServerEmailFromAddress();
    if (typeof configured_from_address === 'string') {
      email_options = { ...email_options, from: configured_from_address };
    }
  }

  const parsed_email_options = await sendEmailRequestBodySchema.safeParseAsync(email_options)
  if (!parsed_email_options.success) {
    console.error("Invalid options to send email with: ", parsed_email_options.error);
    throw new TypeError("Invalid options to send email with!")
  }

  const headers = new Headers();

  const mail_server_access_token: AccessToken = await spoofSuperuserAccessToken({
    client_app_id: getAuthServerAppId(),
    audience_id: mail_api_server_id,
    db,
    redis: redis.client,
    scope: MAIL_SERVER_SEND_SCOPE,
  });

  headers.set("Content-Type", 'application/json');
  headers.set(`Authorization`, `Bearer ${mail_server_access_token.token satisfies string}`)

  const endpoint: string = `${mail_server_url}/api/send`;

  if (debug) {
    console.log(`[sendEmailViaMailServer] Sending email via "${endpoint}" with options: ${JSON.stringify(email_options)}`)
  }

  let response: Response;
  try {
    response = await fetch(
      endpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify(email_options)
      }
    );
  } catch (e: unknown) {
    console.error(`[sendEmailViaMailServer] Request to "${endpoint}" failed before the mail server answered:`, e);
    throw e;
  }
  if (response.ok && response.status >= 200 && response.status < 300) {
    return;
  }

  const error = new MailServerSendError({
    endpoint,
    status: response.status,
    statusText: response.statusText,
    envelope: parseMailServerErrorEnvelope(await readJsonBody(response)),
  });
  console.error(
    `[sendEmailViaMailServer] Mail server refused the email (${error.status} ${error.statusText}` +
      (error.code ? `, ${error.code}` : "") +
      `) at "${endpoint}"` +
      (error.mailServerMessage ? `: ${error.mailServerMessage}` : ""),
  );
  throw error;
}

/** The response body as JSON, or null when it is not JSON (or not readable). */
async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export default sendEmailViaMailServer;
