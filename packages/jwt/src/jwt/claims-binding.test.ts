import { describe, it, expect } from "bun:test";
import {
  EncryptJWT,
  SignJWT,
  decodeJwt,
  exportJWK,
  importJWK,
  jwtDecrypt,
  jwtVerify,
  type CryptoKey,
  type JWTPayload,
} from "jose";
import {
  getAuthServerUrl,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import type { UserData } from "@schemavaults/auth-common";
import { generateJWT } from "./generate";
import { decodeJWT } from "./decode";
import { getExpiryDurationString } from "./expiry";
import { generateNewJwtKeySet, type JWT_Keys } from "./jwt_keys";
import { alg as encryptAlg, enc } from "./encrypt_decrypt_alg";
import signVerifyAlg from "./sign_verify_alg";
import { JWT_CLAIMS_DIGEST_CLAIM } from "./claims-digest";
import type { JwtActorClaim } from "./actor-claim";
import MockUser from "@/tests/MockUser";

const env = "test" as const satisfies SchemaVaultsAppEnvironment;
const auth_server_url: string = getAuthServerUrl(env);
const TEN_MINUTES_AGO = (): number => Date.now() - 10 * 60_000;

/**
 * What an API server holds for its own audience: the private key that
 * decrypts its tokens (it reads them with it). The RSA public key that
 * encrypts them is part of that private key, so it can encrypt too.
 */
async function encryptionKeyFromDecryptionKey(jwt_keys: JWT_Keys): Promise<CryptoKey> {
  const { kty, n, e } = await exportJWK(await jwt_keys.decryption_key);
  return (await importJWK({ kty, n, e }, encryptAlg)) as CryptoKey;
}

/**
 * The API server's attack: decrypt a token minted for it, change its claims
 * and encrypt it again under the same protected header, keeping the
 * auth server's `sig` as it was.
 */
async function rewrap(
  token: string,
  jwt_keys: JWT_Keys,
  tamper: (claims: JWTPayload) => JWTPayload,
): Promise<string> {
  const { payload, protectedHeader } = await jwtDecrypt(token, await jwt_keys.decryption_key);
  return await new EncryptJWT(tamper({ ...payload }))
    .setProtectedHeader(protectedHeader)
    .encrypt(await encryptionKeyFromDecryptionKey(jwt_keys));
}

async function apiServerAccessToken(opts?: {
  user?: UserData;
  actor?: JwtActorClaim;
  scope?: string;
  expires_at?: number;
  iat?: number;
}) {
  const api_server_id: string = crypto.randomUUID();
  const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
    audience_id: api_server_id,
    environment: env,
  });
  const iat: number = opts?.iat ?? Date.now();
  const token = await generateJWT({
    type: "access",
    user: opts?.user ?? new MockUser(),
    audience: api_server_id,
    iat,
    client_app_id: crypto.randomUUID(),
    auth_server_url,
    jwt_keys,
    env,
    ...(opts?.scope ? { scope: opts.scope } : {}),
    ...(opts?.actor ? { actor: opts.actor } : {}),
    ...(opts?.expires_at ? { expires_at: opts.expires_at } : {}),
  });
  const decode = (jwt: string) =>
    decodeJWT({ type: "access", jwt, audience: api_server_id, jwt_keys, env });
  return { api_server_id, jwt_keys, token: token.token, iat, decode };
}

describe("the 'sig' claim binds every claim of the token", () => {
  it("still decodes a token re-encrypted with its claims unchanged", async () => {
    const { jwt_keys, token, decode } = await apiServerAccessToken({ scope: "notes:read" });
    const rewrapped = await rewrap(token, jwt_keys, (claims) => claims);
    expect(rewrapped).not.toBe(token);
    expect((await decode(rewrapped)).scope).toBe("notes:read");
  });

  const tampers: readonly [string, (claims: JWTPayload) => JWTPayload][] = [
    ["the client app (app)", (c) => ({ ...c, app: crypto.randomUUID() })],
    ["the granted scope (scope)", (c) => ({ ...c, scope: "notes:read notes:write admin" })],
    ["the account state (disabled)", (c) => ({ ...c, disabled: false })],
    ["the admin flag (admin)", (c) => ({ ...c, admin: true })],
    ["the email address (email)", (c) => ({ ...c, email: "someone-else@example.com" })],
    ["the email verification (email_verified)", (c) => ({ ...c, email_verified: false })],
    ["the account creation time (created_at)", (c) => ({ ...c, created_at: 1 })],
    [
      // Dodges the tokens_valid_after watermark of a password reset or a
      // disabled account (still in the past: jose refuses a future iat).
      "the issue time (iat)",
      (c) => ({ ...c, iat: (c.iat as number) + 300 }),
    ],
    ["the expiry (exp)", (c) => ({ ...c, exp: (c.exp as number) - 60 })],
    [
      // Dodges every revocation by jti (logout, RFC 7009 revocation).
      "the token id, by dropping it (jti)",
      ({ jti: _jti, ...c }) => c,
    ],
    ["the token id, by replacing it (jti)", (c) => ({ ...c, jti: crypto.randomUUID() })],
    ["a claim added (service_account)", (c) => ({ ...c, service_account: true })],
    [
      "an actor added (act)",
      (c) => ({ ...c, act: { sub: crypto.randomUUID(), client_id: crypto.randomUUID() } }),
    ],
  ];

  for (const [what, tamper] of tampers) {
    it(`refuses a token re-encrypted with ${what} changed`, async () => {
      const user = new MockUser();
      user.disabled = true;
      const { jwt_keys, token, decode } = await apiServerAccessToken({
        user,
        scope: "notes:read",
        iat: TEN_MINUTES_AGO(),
      });
      // The untouched token decodes...
      expect((await decode(token)).disabled).toBeTrue();
      // ...the doctored one does not.
      const rewrapped = await rewrap(token, jwt_keys, tamper);
      expect(decode(rewrapped)).rejects.toThrow();
    });
  }

  it("refuses a delegated token whose actor (act) was dropped", async () => {
    const actor: JwtActorClaim = { sub: crypto.randomUUID(), client_id: crypto.randomUUID() };
    const { jwt_keys, token, decode } = await apiServerAccessToken({ actor });
    expect((await decode(token)).act).toEqual(actor);

    const rewrapped = await rewrap(token, jwt_keys, ({ act: _act, ...c }) => c);
    expect(decode(rewrapped)).rejects.toThrow();
  });

  it("refuses a delegated token whose early expiry (exp) was pushed back", async () => {
    const iat = Date.now();
    const { jwt_keys, token, decode } = await apiServerAccessToken({
      iat,
      actor: { sub: crypto.randomUUID() },
      expires_at: iat + 60_000,
    });
    const rewrapped = await rewrap(token, jwt_keys, (c) => ({
      ...c,
      exp: (c.exp as number) + 3600,
    }));
    expect(decode(rewrapped)).rejects.toThrow();
  });

  it("signs the token's own iat / exp and the digest, which a decoder that predates the digest ignores", async () => {
    const iat = Date.now();
    const { jwt_keys, token, api_server_id } = await apiServerAccessToken({
      iat,
      actor: { sub: crypto.randomUUID() },
      expires_at: iat + 60_000,
    });
    const { payload } = await jwtDecrypt(token, await jwt_keys.decryption_key);
    const sig = payload.sig as string;
    const signed = decodeJwt(sig);
    expect(signed[JWT_CLAIMS_DIGEST_CLAIM]).toBeString();
    expect(signed.iat).toBe(payload.iat);
    // The signature expires with the delegated token, not an hour later.
    expect(signed.exp).toBe(payload.exp);
    // What decoders before the digest check of the signature still passes.
    const { payload: verified } = await jwtVerify(sig, await jwt_keys.verification_key, {
      audience: api_server_id,
      issuer: auth_server_url,
      subject: payload.sub,
      algorithms: [signVerifyAlg],
    });
    expect(verified.jti).toBe(payload.jti);
  });
});

describe("tokens signed before the claims digest", () => {
  /** A token exactly as generateJWT minted it before the claims digest. */
  async function legacyToken() {
    const api_server_id: string = crypto.randomUUID();
    const jwt_keys: JWT_Keys = await generateNewJwtKeySet({
      audience_id: api_server_id,
      environment: env,
    });
    const keyset_id = jwt_keys.keyset_id;
    const user = new MockUser();
    const iat = TEN_MINUTES_AGO();
    const jti = crypto.randomUUID();
    const signing_key = await jwt_keys.signing_key;
    const encryption_key = await jwt_keys.encryption_key;
    if (!signing_key || !encryption_key) throw new Error("Incomplete keyset!");

    const sig = await new SignJWT({ sub: user.uid, uid: user.uid, type: "access", env, jti })
      .setProtectedHeader({ alg: signVerifyAlg, keyset_id, kid: `${keyset_id}-verification` })
      .setAudience(api_server_id)
      .setIssuedAt(iat) // milliseconds, as signJWT did
      .setIssuer(auth_server_url)
      .setExpirationTime(getExpiryDurationString("access"))
      .sign(signing_key);
    const token = await new EncryptJWT({
      uid: user.uid,
      admin: false,
      email: user.email,
      email_verified: true,
      aud: api_server_id,
      app: crypto.randomUUID(),
      disabled: false,
      created_at: user.created_at,
      env,
      sig,
      jti,
    })
      .setProtectedHeader({
        alg: encryptAlg,
        enc,
        keyset_id,
        kid: `${keyset_id}-decryption`,
        aud: api_server_id,
      })
      .setIssuedAt(new Date(iat))
      .setIssuer(auth_server_url)
      .setAudience(api_server_id)
      .setExpirationTime(getExpiryDurationString("access"))
      .setSubject(user.uid)
      .encrypt(encryption_key);
    const decode = (jwt: string) =>
      decodeJWT({ type: "access", jwt, audience: api_server_id, jwt_keys, env });
    return { jwt_keys, token, jti, decode };
  }

  it("still decodes them until they expire", async () => {
    const { token, jti, decode } = await legacyToken();
    expect((await decode(token)).jti).toBe(jti);
  });

  it("refuses one whose jti was dropped", async () => {
    const { jwt_keys, token, decode } = await legacyToken();
    const rewrapped = await rewrap(token, jwt_keys, ({ jti: _jti, ...c }) => c);
    expect(decode(rewrapped)).rejects.toThrow();
  });

  it("refuses one whose iat was moved", async () => {
    const { jwt_keys, token, decode } = await legacyToken();
    const rewrapped = await rewrap(token, jwt_keys, (c) => ({ ...c, iat: (c.iat as number) + 300 }));
    expect(decode(rewrapped)).rejects.toThrow();
  });
});
