import { base64url } from "jose";

/**
 * The claim of the inner `sig` JWS that binds the access / refresh token's
 * other claims to the auth server's signature: the SHA-256 digest of every
 * claim of the encrypted token except `sig` itself
 * ({@link computeJwtClaimsDigest}).
 *
 * The JWE alone does not protect the claims from an API server: it holds
 * the private key that decrypts its own audience's tokens (it needs it to
 * read them), and an RSA private key gives away the public key that
 * encrypts. Without the digest it could decrypt a user's token, change any
 * claim the signature did not cover (`app`, `scope`, `act`, `disabled`,
 * `iat`, `exp`, drop `jti`, ...) and encrypt it again under the original
 * `sig`, e.g. to slip a revoked token past the auth server's revocation
 * checks until it expires.
 */
export const JWT_CLAIMS_DIGEST_CLAIM = "claims_sha256" as const;

/**
 * The JSON text a set of claims is digested as: the claims serialized as
 * the token carries them (`JSON.stringify`, which jose uses to encode the
 * payload: claims set to `undefined` are left out, non-finite numbers
 * become `null`), with the members of every object sorted by name, so the
 * text depends only on the claims' values, never on the order in which
 * they were assembled or parsed back. Arrays keep their order.
 */
export function canonicalizeJwtClaims(claims: Readonly<Record<string, unknown>>): string {
  return canonicalJson(JSON.parse(JSON.stringify(claims)) as unknown);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    const members: string[] = Object.keys(object)
      .sort()
      .map((name: string): string => `${JSON.stringify(name)}:${canonicalJson(object[name])}`);
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The base64url (no padding) SHA-256 digest of a token's claims, as carried
 * by the `sig` JWS in {@link JWT_CLAIMS_DIGEST_CLAIM}. `claims` is every
 * claim of the encrypted token but `sig`: generateJWT digests the claims it
 * is about to encrypt, decodeJWT the ones it decrypted, and the signature
 * verifies only when the two digests are equal.
 *
 * @throws {TypeError} when `claims` carries `sig`: the signature cannot
 * cover itself, and a caller passing it would never match.
 */
export async function computeJwtClaimsDigest(
  claims: Readonly<Record<string, unknown>>,
): Promise<string> {
  if (Object.prototype.hasOwnProperty.call(claims, "sig")) {
    throw new TypeError("The claims digest covers every claim except 'sig'; leave 'sig' out.");
  }
  const digest: ArrayBuffer = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalizeJwtClaims(claims)),
  );
  return base64url.encode(new Uint8Array(digest));
}
