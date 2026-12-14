/**
 * The API scope the mail server's `POST /api/send` requires of an access
 * token: `mail:send`, as defined by the mail server's `api-scopes.json`
 * manifest (synced to this auth server by the mail server's CI).
 *
 * The mail server requires one of its API scopes for every operation an
 * access token can call, and it does not exempt administrators, so the
 * superuser token this server mints to send its own emails
 * ({@link sendEmailViaMailServer}) must carry it. Mail servers that predate
 * API scopes ignore the claim.
 */
export const MAIL_SERVER_SEND_SCOPE = "mail:send" as const;

export default MAIL_SERVER_SEND_SCOPE;
