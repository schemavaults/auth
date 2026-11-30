import { describe, it, expect } from "bun:test";
import { signJWT } from "./sign";
import { generateNewJwtKeySet, type JWT_Keys } from "./jwt_keys";
import { verifyJWTSignature } from "./verify_signature";
import type { AuthTokenTypes } from "@schemavaults/auth-common";
import {
  decodeJwt,
  decodeProtectedHeader,
  type ProtectedHeaderParameters,
} from "jose";
import signVerifyAlgorithm from "./sign_verify_alg";
import { computeJwtClaimsDigest } from "./claims-digest";
import {
  getAuthServerUrl,
  DEFAULT_AUTH_SERVER_APP_ID,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";

const iat: number = Date.now();
const type: AuthTokenTypes = "refresh";
// Keysets are stored/looked-up by the stable app id; the token `aud` uses the URL.
const keyset_audience_id: string = DEFAULT_AUTH_SERVER_APP_ID;
const audience: string = getAuthServerUrl();
const email = "jalexwhitman@gmail.com" as const satisfies string;
const uid: string = crypto.randomUUID();
const sub: string = uid;
const env: SchemaVaultsAppEnvironment = "test";
const environment = env;
// What generateJWT signs: the digest of the token's other claims.
const claims_sha256: string = await computeJwtClaimsDigest({ uid, sub, email });

describe("JWT Signature 'sig' field", async (): Promise<void> => {
  it("can sign a JWT", async () => {
    const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
      audience_id: keyset_audience_id,
      environment,
    });
    const sig: string = await signJWT({
      jwt_keys,
      audience,
      iat,
      email,
      uid,
      type,
      env,
      claims_sha256,
    });
    expect(sig).toBeString();
    expect(sig.length).toBeGreaterThan(0);
  });

  it("can sign and validate a JWT", async () => {
    const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
      audience_id: keyset_audience_id,
      environment,
    });

    const sig: string = await signJWT({
      jwt_keys,
      audience,
      iat,
      email,
      uid,
      type,
      env,
      claims_sha256,
    });

    const result: boolean = await verifyJWTSignature({
      jwt_keys,
      jwt: sig,
      aud: audience,
      iat: Math.floor(iat / 1000),
      type,
      sub,
      uid,
      env,
      claims_sha256,
    });

    expect(result).toBeTrue();
  });

  it("refuses a signature found in a token whose claims it does not cover", async () => {
    const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
      audience_id: keyset_audience_id,
      environment,
    });

    const sig: string = await signJWT({
      jwt_keys,
      audience,
      iat,
      email,
      uid,
      type,
      env,
      claims_sha256,
    });

    const result: boolean = await verifyJWTSignature({
      jwt_keys,
      jwt: sig,
      aud: audience,
      iat: Math.floor(iat / 1000),
      type,
      sub,
      uid,
      env,
      claims_sha256: await computeJwtClaimsDigest({ uid, sub, email, admin: true }),
    });

    expect(result).toBeFalse();
  });

  it("signs the claims digest and NumericDate iat / exp", async () => {
    const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
      audience_id: keyset_audience_id,
      environment,
    });
    const exp: number = Math.floor(iat / 1000) + 60;
    const sig: string = await signJWT({
      jwt_keys,
      audience,
      iat,
      exp,
      email,
      uid,
      type,
      env,
      claims_sha256,
    });
    const payload = decodeJwt(sig);
    expect(payload.claims_sha256).toBe(claims_sha256);
    expect(payload.iat).toBe(Math.floor(iat / 1000));
    expect(payload.exp).toBe(exp);
  });

  it("refuses to sign without a claims digest", async () => {
    const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
      audience_id: keyset_audience_id,
      environment,
    });
    expect(
      signJWT({
        jwt_keys,
        audience,
        iat,
        email,
        uid,
        type,
        env,
        claims_sha256: "",
      }),
    ).rejects.toThrow();
  });

  it("can sign a JWT with just the signing key", async () => {
    const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
      audience_id: keyset_audience_id,
      environment,
    });
    const keyset_id: string = jwt_keys.keyset_id;
    const signing_key_promise: Promise<CryptoKey> | null = jwt_keys.signing_key;
    if (!signing_key_promise) {
      throw new Error("Signing key not found in generated keyset!");
    }
    const signing_key: CryptoKey = await signing_key_promise;
    const sig: string = await signJWT({
      signing_key,
      keyset_id,
      audience,
      iat,
      email,
      uid,
      type,
      env,
      claims_sha256,
    });
    expect(sig).toBeString();
    expect(sig.length).toBeGreaterThan(0);
    const header: ProtectedHeaderParameters = decodeProtectedHeader(sig);
    expect(header.alg).toBeString();
    expect(header.alg).toBe(signVerifyAlgorithm);
    expect(header.keyset_id).toBeString();
    expect(header.keyset_id).toBe(keyset_id);
  });
});
