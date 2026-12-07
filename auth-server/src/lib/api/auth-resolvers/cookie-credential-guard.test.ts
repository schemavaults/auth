import { beforeEach, describe, expect, mock, test } from "bun:test";
import { AccessTokenCookieName, RefreshTokenCookieName } from "@schemavaults/auth-common";

mock.module("server-only", () => ({}));

// Token verification needs the database: stand in for it, recording which
// credential each request was authenticated with.
const verified: { scheme: string; token: string }[] = [];
mock.module("./token-source-principal", () => ({
  principalFromTokenSource: async (
    _context: unknown,
    scheme: string,
    source: { token: string },
  ) => {
    verified.push({ scheme, token: source.token });
    return { user: { uid: `uid-of-${scheme}` }, isAdmin: false };
  },
}));

const { z, requireAuth } = await import("@schemavaults/openapi-operations");
const { createApiApp } = await import("../app");
const { defineOperation } = await import("../context");
const { accessTokenBearerScheme, clientAppSessionCookieScheme, sessionCookieScheme, sessionSchemes } =
  await import("../auth-schemes");
const { default: getAuthServerAppId } = await import("@/lib/config/auth-server-app-id");

const AUTH_ORIGIN = "http://localhost";
const SIBLING_ORIGIN = "http://evil.localhost";
const SESSION_COOKIE = `${RefreshTokenCookieName(getAuthServerAppId())}=${"r".repeat(100)}`;
const ACCESS_COOKIE = `${AccessTokenCookieName(getAuthServerAppId())}=${"a".repeat(100)}`;

const ok = { 200: { description: "ok", schema: z.object({ uid: z.string() }) } } as const;

function probe(method: "get" | "post" | "put" | "patch" | "delete") {
  return defineOperation({
    method,
    path: "/api/probe",
    summary: `Probe ${method}`,
    description: "A test operation guarded by the session schemes.",
    tags: [],
    auth: requireAuth({ schemes: sessionSchemes }),
    responses: ok,
    handler: (ctx) => ctx.json(200, { uid: ctx.auth.user.uid as string }),
  });
}

const clientAppProbe = defineOperation({
  method: "post",
  path: "/api/probe/{client_app_id}",
  summary: "Client app probe",
  description: "A test operation guarded by the per-client-app cookie.",
  tags: [],
  auth: requireAuth({ schemes: [clientAppSessionCookieScheme] }),
  request: { params: z.object({ client_app_id: z.string() }) },
  responses: ok,
  handler: (ctx) => ctx.json(200, { uid: ctx.auth.user.uid as string }),
});

const app = createApiApp([
  probe("get"),
  probe("post"),
  probe("put"),
  probe("patch"),
  probe("delete"),
  clientAppProbe,
]);

function send(method: string, path: string, headers: Record<string, string>): Promise<Response> {
  return Promise.resolve(
    app.fetch(
      new Request(`${AUTH_ORIGIN}${path}`, { method, headers: { host: "localhost", ...headers } }),
    ),
  );
}

beforeEach(() => {
  verified.length = 0;
});

describe("cookie credentials on cross-site requests", () => {
  test.each([["POST"], ["PUT"], ["PATCH"], ["DELETE"]])(
    "refuse the session cookie on a %s from a sibling subdomain before verifying it",
    async (method) => {
      const response = await send(method, "/api/probe", {
        cookie: SESSION_COOKIE,
        origin: SIBLING_ORIGIN,
        "sec-fetch-site": "same-site",
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ success: false, error: "cross_site_request" });
      expect(verified).toEqual([]);
    },
  );

  test("refuse the access token cookie too", async () => {
    const response = await send("POST", "/api/probe", { cookie: ACCESS_COOKIE, origin: SIBLING_ORIGIN });
    expect(response.status).toBe(403);
    expect(verified).toEqual([]);
  });

  test("refuse the per-client-app refresh cookie too", async () => {
    const response = await send("POST", "/api/probe/notes-web", {
      cookie: `${RefreshTokenCookieName("notes-web")}=${"c".repeat(100)}`,
      "sec-fetch-site": "cross-site",
    });
    expect(response.status).toBe(403);
    expect(verified).toEqual([]);
  });

  test("ignore the cookie when an Authorization header carries the credential", async () => {
    const response = await send("POST", "/api/probe", {
      cookie: SESSION_COOKIE,
      origin: SIBLING_ORIGIN,
      authorization: `Bearer ${"b".repeat(100)}`,
    });
    expect(response.status).toBe(200);
    expect(verified).toEqual([
      { scheme: accessTokenBearerScheme.name, token: "b".repeat(100) },
    ]);
  });

  test("answer 401, not 403, to a cross-site request without any credential", async () => {
    const response = await send("POST", "/api/probe", { origin: SIBLING_ORIGIN });
    expect(response.status).toBe(401);
  });
});

describe("cookie credentials that stay accepted", () => {
  test("a state-changing request from the auth server's own pages", async () => {
    const response = await send("POST", "/api/probe", {
      cookie: SESSION_COOKIE,
      origin: AUTH_ORIGIN,
      "sec-fetch-site": "same-origin",
    });
    expect(response.status).toBe(200);
    expect(verified.map((v) => v.scheme)).toEqual([sessionCookieScheme.name]);
  });

  test("a non-browser request (no Origin, no Sec-Fetch-Site)", async () => {
    const response = await send("DELETE", "/api/probe", { cookie: SESSION_COOKIE });
    expect(response.status).toBe(200);
  });

  test("a GET from a sibling subdomain (reads must not change state)", async () => {
    const response = await send("GET", "/api/probe", {
      cookie: SESSION_COOKIE,
      origin: SIBLING_ORIGIN,
      "sec-fetch-site": "same-site",
    });
    expect(response.status).toBe(200);
  });
});
