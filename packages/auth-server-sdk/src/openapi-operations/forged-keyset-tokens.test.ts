// Security audit 2026-12-03, MEDIUM-1: a bearer token whose header names a
// made-up keyset made every request discard the resource server's cached
// JWKS and download it from the auth server again, and a refused download
// turned into a 500 for every user. Through the default RemoteJwtKeyManager
// of createSchemaVaultsAuthResolvers(), such tokens must each answer 401,
// cost the auth server at most one download per refresh interval, and leave
// legitimate tokens verifying.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
  spyOn,
  type Mock,
} from "bun:test";
import type { SchemaVaultsAppEnvironment } from "@schemavaults/app-definitions";
import type { UserData } from "@schemavaults/auth-common";
import {
  generateNewJwtKeySet,
  JWT_Factory,
  SigningKeyPairFactory,
  to_public_jwks,
  type JWT_Keys,
} from "@schemavaults/jwt";
import {
  createOperationDefiner,
  createOperationsApp,
  requireAuth,
  schemaVaultsAccessTokenBearerScheme,
  z,
} from "@schemavaults/openapi-operations";
import { JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME } from "@/env/loadJwksAccessPrivateKey";
import { createSchemaVaultsAuthResolvers } from "./create-schemavaults-auth-resolvers";

const environment = "test" as const satisfies SchemaVaultsAppEnvironment;
const MIN_INTERVAL_MS = 30 * 1000;

let testCounter = 0;
function uniqueApiServerId(): string {
  testCounter++;
  return `forged-keyset-test-api-${testCounter}`;
}

const define = createOperationDefiner<unknown, UserData>();
const whoami = define({
  method: "get",
  path: "/api/whoami",
  summary: "Who am I",
  auth: requireAuth({ schemes: [schemaVaultsAccessTokenBearerScheme] }),
  responses: {
    200: { description: "ok", schema: z.object({ uid: z.string() }) },
  },
  handler: (ctx) => ctx.json(200, { uid: ctx.auth.user.uid }),
});

const originalFetch = globalThis.fetch;
const originalPrivateKey = process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME];
let downloads = 0;
let now = 0;
let silenced: Mock<(...args: unknown[]) => void>[] = [];

function advance(ms: number): void {
  now += ms;
  setSystemTime(new Date(now));
}

function authServerAnswers(respond: () => Response): void {
  globalThis.fetch = (async () => {
    downloads++;
    return respond();
  }) as unknown as typeof fetch;
}

/** A resource server whose auth server publishes `keyset`, and a valid token for it. */
async function resourceServer() {
  const api_server_id = uniqueApiServerId();
  const keyset: JWT_Keys = await generateNewJwtKeySet({
    audience_id: api_server_id,
    environment,
  });
  const jwks = await to_public_jwks(keyset);
  authServerAnswers(() => Response.json(jwks));
  const uid = crypto.randomUUID();
  const { token } = await new JWT_Factory({
    user: {
      uid,
      sub: uid,
      email: "forged-keyset@example.com",
      email_verified: true,
      created_at: Date.now(),
      admin: false,
      disabled: false,
    },
    client_app_id: api_server_id,
    jwt_keys: keyset,
    environment,
    user_organizations: [],
  }).access(api_server_id);

  const app = createOperationsApp<unknown, UserData>({
    operations: [whoami],
    authResolvers: createSchemaVaultsAuthResolvers({
      apiServerId: api_server_id,
      environment,
    }),
  });
  const request = (bearer: string) =>
    app.request("/api/whoami", {
      headers: { authorization: `Bearer ${bearer}` },
    });
  return { request, token, uid };
}

/** `token` with its header naming another keyset; the rest left as is. */
function namingKeyset(token: string, keyset_id: string): string {
  const [header, ...rest] = token.split(".");
  const decoded = JSON.parse(
    Buffer.from(header!, "base64url").toString("utf8"),
  ) as { kid: string; keyset_id: string };
  const forged = {
    ...decoded,
    kid: decoded.kid.replace(decoded.keyset_id, keyset_id),
    keyset_id,
  };
  return [
    Buffer.from(JSON.stringify(forged)).toString("base64url"),
    ...rest,
  ].join(".");
}

beforeEach(async () => {
  const [private_key] = await new SigningKeyPairFactory().generate("base64url");
  process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] = private_key;
  downloads = 0;
  now = Date.now();
  setSystemTime(new Date(now));
  silenced = [
    spyOn(console, "warn").mockImplementation(() => {}),
    spyOn(console, "error").mockImplementation(() => {}),
    spyOn(console, "log").mockImplementation(() => {}),
  ];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setSystemTime();
  for (const spy of silenced) spy.mockRestore();
  if (originalPrivateKey === undefined) {
    delete process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME];
  } else {
    process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] = originalPrivateKey;
  }
});

describe("tokens naming a made-up keyset", () => {
  it("answer 401 each, cost at most one JWKS download per interval, and leave valid tokens verifying", async () => {
    const { request, token, uid } = await resourceServer();
    const ok = await request(token);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ uid });
    expect(downloads).toBe(1);

    advance(MIN_INTERVAL_MS);
    const forged = Array.from({ length: 1000 }, () =>
      namingKeyset(token, crypto.randomUUID()),
    );
    const simultaneous = await Promise.all(forged.slice(0, 500).map(request));
    const sequential: number[] = [];
    for (const bearer of forged.slice(500)) {
      sequential.push((await request(bearer)).status);
    }
    expect(simultaneous.every((res) => res.status === 401)).toBe(true);
    expect(sequential.every((status) => status === 401)).toBe(true);
    expect(downloads).toBe(2);

    expect((await request(token)).status).toBe(200);
    expect(downloads).toBe(2);
  });

  it("still answer 401, not 500, when the auth server refuses the refresh they trigger", async () => {
    const { request, token } = await resourceServer();
    expect((await request(token)).status).toBe(200);

    authServerAnswers(
      () => new Response(JSON.stringify({ error: "rate limited by WAF" }), { status: 403 }),
    );
    advance(MIN_INTERVAL_MS);
    for (let i = 0; i < 20; i++) {
      expect(
        (await request(namingKeyset(token, crypto.randomUUID()))).status,
      ).toBe(401);
    }
    expect((await request(token)).status).toBe(200);
    expect(downloads).toBe(2);
  });
});
