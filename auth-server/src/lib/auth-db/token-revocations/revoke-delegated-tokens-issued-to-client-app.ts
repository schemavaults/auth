import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import { appIdSchema } from "@schemavaults/app-definitions";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { IssuedTokenGrantType } from "@/lib/auth-db/issued-tokens/issued-tokens-table";
import type { NewTokenRevocationRow } from "./token-revocations-table";

/** The `issued_tokens.grant_type` of delegated (RFC 8693) access tokens. */
const DELEGATED_TOKEN_GRANT_TYPE = "token_exchange" as const satisfies IssuedTokenGrantType;

/**
 * Revokes every unexpired DELEGATED access token (RFC 8693, recorded with
 * `grant_type = 'token_exchange'`) that `client_app_id` obtained for its
 * users. The token exchange grant always makes the client's service account
 * the actor (`act`) of those tokens, so this is how disabling or deleting
 * that service account (`setUserDisabled`, `deleteUser`) cuts the client's
 * agents off: introspection and resource servers that check revocation
 * refuse the tokens at once instead of when they expire.
 *
 * A delegated token's `sub` is its user, not the service account, so the
 * service account's own `tokens_valid_after` watermark does not reach it
 * and deleting the service account cascades none of its rows. The
 * revocations are keyed by the token's user (`token_revocations.uid`) and
 * survive the service account's deletion.
 *
 * Issued-token tracking is best-effort (a failed audit insert never blocks
 * issuance), so introspection also checks the actor's account itself
 * (`evaluateIntrospectedTokenActivity`) rather than relying on this.
 *
 * Returns the number of tokens this call revoked.
 */
export async function revokeDelegatedTokensIssuedToClientApp(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  client_app_id: string,
  now: number = Date.now(),
): Promise<number> {
  if (!appIdSchema.safeParse(client_app_id).success) {
    throw new TypeError("Invalid client_app_id: expected a valid app id");
  }

  // Tokens already revoked (logout, the client's own RFC 7009 revocation)
  // are skipped, so the count reflects what this call revoked.
  const issued = await db
    .selectFrom("issued_tokens")
    .leftJoin("token_revocations", "token_revocations.jti", "issued_tokens.jti")
    .select(["issued_tokens.jti", "issued_tokens.uid", "issued_tokens.expires_at"])
    .where("issued_tokens.client_app_id", "=", client_app_id)
    .where("issued_tokens.grant_type", "=", DELEGATED_TOKEN_GRANT_TYPE)
    .where("issued_tokens.expires_at", ">", now)
    .where("token_revocations.jti", "is", null)
    .execute();

  if (issued.length === 0) {
    return 0;
  }

  const rows: NewTokenRevocationRow[] = issued.map((row) => ({
    jti: row.jti,
    uid: row.uid,
    expires_at:
      typeof row.expires_at === "string"
        ? parseInt(row.expires_at, 10)
        : Number(row.expires_at),
    revoked_at: now,
    // An administrative revocation: immediate, no rotation-reuse grace.
    reason: null,
  }));

  await db
    .insertInto("token_revocations")
    .values(rows)
    .onConflict((oc) => oc.column("jti").doNothing())
    .execute();

  return rows.length;
}

export default revokeDelegatedTokensIssuedToClientApp;
