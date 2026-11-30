import { type JWTPayload, type CryptoKey, SignJWT } from "jose";
import JWT_Keys from "./jwt_keys";
import { getExpiryTime } from "./expiry";
import type { AuthTokenTypes } from "@schemavaults/auth-common";
import {
  getAuthServerUrl,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import signAndVerifyAlg from "./sign_verify_alg";
import isValidUuid from "@/utils/isValidUuid";
import { JWT_CLAIMS_DIGEST_CLAIM } from "./claims-digest";

interface BaseSignJSONWebTokenInputOptions<TokenType extends AuthTokenTypes> {
  /** When the token is issued, in unix MILLISECONDS (floored to seconds). */
  iat: number;
  uid: string;
  email: string;
  audience: string;
  type: TokenType;
  env: SchemaVaultsAppEnvironment;
  auth_server_url?: string;
  jti?: string;
  /**
   * The digest of every other claim of the token the signature is for
   * (computeJwtClaimsDigest in claims-digest.ts), signed as
   * `claims_sha256` so that no claim can be changed under the signature.
   */
  claims_sha256: string;
  /**
   * When the token expires, in unix SECONDS: the token's own `exp`, so the
   * signature expires with a token that expires early. Defaults to `iat`
   * plus the type's lifetime.
   */
  exp?: number;
}

interface SignJSONWebTokenInputWithAllKeysOptions<
  TokenType extends AuthTokenTypes,
> extends BaseSignJSONWebTokenInputOptions<TokenType> {
  jwt_keys: JWT_Keys;
}

interface SignJSONWebTokenInputWithSigningCryptoKeyOptions<
  TokenType extends AuthTokenTypes,
> extends BaseSignJSONWebTokenInputOptions<TokenType> {
  signing_key: CryptoKey;
  keyset_id: string;
}

export type SignJSONWebTokenInputOptions<TokenType extends AuthTokenTypes> =
  | SignJSONWebTokenInputWithAllKeysOptions<TokenType>
  | SignJSONWebTokenInputWithSigningCryptoKeyOptions<TokenType>;

export async function signJWT<TokenType extends AuthTokenTypes>({
  type,
  uid,
  env,
  auth_server_url = getAuthServerUrl(env),
  ...opts
}: SignJSONWebTokenInputOptions<TokenType>): Promise<string> {
  const sub: string = uid;

  if (typeof uid !== "string" || typeof sub !== "string" || uid !== sub) {
    throw new Error("uid and sub must be defined and equal strings");
  }

  let private_signing_key: CryptoKey;
  let keyset_id: string;
  try {
    if ("jwt_keys" in opts && opts.jwt_keys instanceof JWT_Keys) {
      const jwt_keys: JWT_Keys = opts.jwt_keys;
      const private_key_promise: Promise<CryptoKey> | null =
        jwt_keys.signing_key;
      if (!private_key_promise) {
        throw new Error("Failed to load private signing key from key store!");
      }
      private_signing_key = await private_key_promise;
      keyset_id = jwt_keys.keyset_id;
    } else if ("signing_key" in opts) {
      private_signing_key = opts.signing_key;
      keyset_id = opts.keyset_id;
    } else {
      throw new Error("Neither JWT keys nor signing key provided!");
    }
  } catch (e: unknown) {
    console.error(
      "Failed to load private signing key from key store or input options: ",
      e,
    );
    throw new Error(
      "Failed to load private signing key from key store or input options!",
    );
  }

  if (typeof keyset_id !== "string") {
    throw new TypeError("Invalid keyset ID provided!", {
      cause: `'keyset_id' is not a string! Received type '${typeof keyset_id}'.`,
    });
  } else if (!isValidUuid(keyset_id)) {
    throw new TypeError("Invalid keyset ID provided!", {
      cause: `'keyset_id' is not a valid UUID!`,
    });
  }

  if (typeof auth_server_url !== "string" || auth_server_url.length === 0) {
    throw new TypeError(
      "Failed to resolve auth server URL to be used as 'iss' claim!",
    );
  }

  if (
    typeof opts.claims_sha256 !== "string" ||
    opts.claims_sha256.length === 0
  ) {
    throw new TypeError("Missing the token's claims digest ('claims_sha256') to sign!");
  }

  if (typeof opts.iat !== "number" || !Number.isFinite(opts.iat)) {
    throw new TypeError("Invalid 'iat': expected unix milliseconds");
  }
  const iat_seconds: number = Math.floor(opts.iat / 1000);
  const exp_seconds: number =
    opts.exp ?? Math.floor(getExpiryTime(type, opts.iat) / 1000);
  if (!Number.isInteger(exp_seconds) || exp_seconds <= iat_seconds) {
    throw new TypeError("Invalid 'exp': expected unix seconds after 'iat'");
  }

  const signaturePayload: JWTPayload = {
    sub,
    uid,
    type,
    env,
    ...(opts.jti ? { jti: opts.jti } : {}),
    // Binds every claim of the token, the ones above included (see
    // claims-digest.ts). Decoders before it ignore it: jose verifies the
    // claims they ask about and lets the others through.
    [JWT_CLAIMS_DIGEST_CLAIM]: opts.claims_sha256,
  };

  try {
    return await new SignJWT(signaturePayload)
      .setProtectedHeader({
        alg: signAndVerifyAlg,
        keyset_id,
        kid: `${keyset_id}-verification`, // the key needed for verification
      })
      .setAudience(opts.audience)
      // Unix seconds, like the token's own `iat` and `exp`. Signatures
      // without a claims digest carried `iat` in milliseconds (see
      // signature-claims-binding.ts).
      .setIssuedAt(iat_seconds)
      .setIssuer(auth_server_url)
      .setExpirationTime(exp_seconds)
      .sign(private_signing_key);
  } catch (e: unknown) {
    console.error("Failed to sign JWT: ", e);
    throw new Error("Failed to sign JWT!");
  }
}
