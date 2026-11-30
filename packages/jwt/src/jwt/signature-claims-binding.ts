import type { JWTPayload } from "jose";
import { JWT_CLAIMS_DIGEST_CLAIM } from "./claims-digest";

/** What the `sig` JWS of a token is checked against: the decrypted token. */
export interface TokenClaimsToBind {
  /**
   * The digest of every claim of the decrypted token except `sig`
   * (computeJwtClaimsDigest).
   */
  claims_sha256: string;
  /** The token's `iat`, in unix seconds. */
  iat: number;
  /** The token's `jti`; undefined when it carries none. */
  jti?: string;
}

/**
 * Throws unless the verified payload of a token's `sig` JWS binds the
 * claims of the token it was found in, so that a party able to decrypt and
 * re-encrypt the token (the API server it is for) cannot change them.
 *
 *  - `jti` must be the same in both, present in both or absent from both:
 *    a token whose `jti` was dropped would otherwise skip every check of
 *    revocation by `jti`.
 *  - A signature carrying the claims digest ({@link JWT_CLAIMS_DIGEST_CLAIM},
 *    every token generated since it was introduced) must carry the digest
 *    of exactly the token's claims: any claim changed, added or removed
 *    breaks it.
 *  - A signature without the digest was generated before it, when the
 *    signature carried its `iat` in unix milliseconds: the token's `iat`
 *    (unix seconds) must be the same second. Nothing else can be checked
 *    for such a token. It is accepted only until its signature expires
 *    (jose verifies the signature's `exp`), at most one token lifetime after
 *    the auth server started signing the digest; then this branch is dead
 *    and can be removed.
 *
 * The signature's `sub`, `aud`, `iss`, `env` and `type` are checked by the
 * caller (verifyJWTSignature).
 */
export function assertSignatureBindsTokenClaims(
  signature_payload: JWTPayload,
  token: TokenClaimsToBind,
): void {
  if (signature_payload.jti !== token.jti) {
    throw new Error("JTI mismatch between outer token and signature!");
  }

  const signed_digest: unknown = signature_payload[JWT_CLAIMS_DIGEST_CLAIM];
  if (signed_digest !== undefined) {
    if (typeof signed_digest !== "string" || signed_digest !== token.claims_sha256) {
      throw new Error("The token's claims do not match the claims its signature covers!");
    }
    return;
  }

  const signed_iat: unknown = signature_payload.iat;
  if (
    typeof signed_iat !== "number" ||
    !Number.isFinite(signed_iat) ||
    Math.floor(signed_iat / 1000) !== token.iat
  ) {
    throw new Error("'iat' mismatch between outer token and signature!");
  }
}

export default assertSignatureBindsTokenClaims;
