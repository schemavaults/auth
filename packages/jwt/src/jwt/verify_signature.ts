import {
  type JWTPayload,
  jwtVerify,
  type JWTVerifyResult,
  type CryptoKey,
  decodeProtectedHeader,
  ProtectedHeaderParameters,
} from "jose";
import { JWT_Keys } from "./jwt_keys";
import type { AuthTokenTypes } from "@schemavaults/auth-common";
import {
  getAuthServerUrl,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import isValidUuid from "@/utils/isValidUuid";
import signVerifyAlg from "./sign_verify_alg";
import { assertSignatureBindsTokenClaims } from "./signature-claims-binding";

interface BaseVerifyJWTSignatureInputOptions<TokenType extends AuthTokenTypes> {
  /** The `sig` JWS. */
  jwt: string;
  aud: string;
  /** The `iat` of the token the signature was found in, in unix seconds. */
  iat: number;
  type: TokenType;
  sub: string;
  uid: string;
  env: SchemaVaultsAppEnvironment;
  auth_server_url?: string;
  /** The `jti` of the token the signature was found in, if it has one. */
  jti?: string;
  /**
   * The digest of every claim of the token the signature was found in
   * except `sig` (computeJwtClaimsDigest): the signature must cover exactly
   * these claims (see signature-claims-binding.ts).
   */
  claims_sha256: string;
}

interface VerifyJWTSignatureInputWithAllKeysOptions<
  TokenType extends AuthTokenTypes,
> extends BaseVerifyJWTSignatureInputOptions<TokenType> {
  jwt_keys: JWT_Keys;
}

interface VerifyJWTSignatureInputWithVerificationKeyOptions<
  TokenType extends AuthTokenTypes,
> extends BaseVerifyJWTSignatureInputOptions<TokenType> {
  verification_key: CryptoKey;
  keyset_id: string;
}

export type VerifyJWTSignatureInputOptions<TokenType extends AuthTokenTypes> =
  | VerifyJWTSignatureInputWithAllKeysOptions<TokenType>
  | VerifyJWTSignatureInputWithVerificationKeyOptions<TokenType>;

export async function verifyJWTSignature<TokenType extends AuthTokenTypes>({
  jwt,
  env,
  auth_server_url = getAuthServerUrl(env),
  ...opts
}: VerifyJWTSignatureInputOptions<TokenType>): Promise<boolean> {
  if (typeof opts.aud !== "string") {
    console.error("Did not receive an audience option!");
    return false;
  }

  if (!opts.sub || !opts.uid || opts.sub !== opts.uid) {
    throw new Error("Invalid sub/uid field for jwt!");
  }

  let verification_key: CryptoKey;
  let keyset_id: string;
  try {
    if ("jwt_keys" in opts && opts.jwt_keys instanceof JWT_Keys) {
      const verifierKeyPromise: Promise<CryptoKey> =
        opts.jwt_keys.verification_key;
      verification_key = await verifierKeyPromise;
      keyset_id = opts.jwt_keys.keyset_id;
    } else if ("verification_key" in opts) {
      verification_key = opts.verification_key;
      keyset_id = opts.keyset_id;
    } else {
      throw new Error("Invalid input options, missing verification key!");
    }
  } catch (e: unknown) {
    console.error(
      "Failed to retrieve verification key from key store or input options: ",
      e,
    );
    throw new Error(
      "Failed to retrieve verification key from key store or input options!",
    );
  }

  if (!isValidUuid(keyset_id)) {
    throw new Error("Invalid keyset id!");
  }

  let alg: string;
  let kid: string;
  try {
    const header: ProtectedHeaderParameters = decodeProtectedHeader(jwt);
    if (!header.alg || typeof header.alg !== "string") {
      throw new Error("Missing 'alg' claim in protected header!");
    }
    alg = header.alg;
    if (!header.kid || typeof header.kid !== "string") {
      throw new Error("Missing 'kid' claim in protected header!");
    }
    kid = header.kid;
    if (header.keyset_id !== keyset_id) {
      throw new Error(
        "Invalid keyset id; mismatch between 'keyset_id' in header and keyset ID associated with verification key!",
      );
    }
  } catch (e: unknown) {
    console.error("Failed to decode protected header: ", e);
    throw new Error("Failed to decode protected header!");
  }

  if (alg !== signVerifyAlg) {
    throw new Error(
      "Invalid algorithm; mismatch between 'alg' in header and algorithm associated with verification key!",
    );
  }

  if (kid !== `${keyset_id}-verification`) {
    throw new Error(
      "Invalid key id; mismatch between 'kid' in header and key ID associated with verification key!",
    );
  }

  if (typeof auth_server_url !== "string" || auth_server_url.length === 0) {
    throw new TypeError(
      "Missing 'auth_server_url' to use as 'iss' claim verifier!",
    );
  }

  try {
    const verify_result: JWTVerifyResult<JWTPayload> = await jwtVerify(
      jwt,
      verification_key,
      {
        audience: opts.aud,
        issuer: auth_server_url,
        subject: opts.sub,
        algorithms: [signVerifyAlg],
      },
    );

    if (verify_result.payload.aud !== opts.aud) {
      throw new Error("Decoded payload does not match input audience!");
    }

    if (verify_result.payload.iss !== auth_server_url) {
      throw new Error("Unexpected 'iss' claim in signature token!");
    }

    if (verify_result.payload.env !== env) {
      throw new Error("App environment mismatch!");
    }

    // signJWT puts the token's type into the signature payload. It MUST
    // match the type the caller is verifying for: access and refresh
    // tokens minted for the auth server's own audience are otherwise
    // indistinguishable (same `aud`, `iss`, keyset and subject), so without
    // this check a refresh token passes as a first-party access token and
    // an access token can be redeemed as a refresh token.
    if (verify_result.payload.type !== opts.type) {
      throw new Error(
        "Token type mismatch between expected type and signature!",
      );
    }

    // Every other claim of the token (the claims an API server could
    // change by decrypting and re-encrypting it): see
    // signature-claims-binding.ts.
    assertSignatureBindsTokenClaims(verify_result.payload, {
      claims_sha256: opts.claims_sha256,
      iat: opts.iat,
      jti: opts.jti,
    });
  } catch (e: unknown) {
    console.error("Failed to verify jwt signature: ", e);
    return false;
  }

  return true;
}
