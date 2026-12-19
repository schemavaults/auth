import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { UserData } from "@schemavaults/auth-common";
import type { TokenActor } from "@schemavaults/auth-server-sdk";
import type { AuthResolvers } from "@schemavaults/openapi-operations";
import type { AuthServerApiContext } from "@/lib/api/context";

// Every method of /api/me/account-deletion takes the user's own credential
// only: an agent holding a delegated (RFC 8693) token for the user is
// refused with 403 `delegated_caller_refused` before the handler runs. The
// principals come from the auth server's own `principalFromRouteGuard()`,
// as its session resolvers build them from a verified token; only token
// verification and the status loader are stubbed.

// The operations' imports pull in the `server-only` marker, which throws
// outside a React Server Components bundle.
mock.module("server-only", () => ({}));

const USER = {
  uid: "6f1c1f4e-8a39-4c43-9b3e-2f0d6a1d6a10",
  email: "user@example.com",
  admin: false,
  disabled: false,
} as unknown as UserData;

const AGENT: TokenActor = {
  uid: "0b6a1c1e-7f0e-4c43-9a4e-6d1b0a6c9f11",
  sub: "schemavaults-auth|0b6a1c1e-7f0e-4c43-9a4e-6d1b0a6c9f11",
  client_id: "notes-agents",
  prior_actor: null,
};

/** The actor of the token the next request presents; null for the user's own token. */
let presentedActor: TokenActor | null = null;
let statusLoads = 0;

const statusModule = await import("@/lib/account-deletion/load-account-deletion-status");
mock.module("@/lib/account-deletion/load-account-deletion-status", () => ({
  ...statusModule,
  loadAccountDeletionStatus: async () => {
    statusLoads += 1;
    return {
      enabled: true,
      grace_period_days: 14,
      request: null,
      blockers: [],
      impact: {
        organizations_deleted: [],
        organization_memberships_removed: 0,
        owned_apps_deleted: 0,
        owned_api_servers_deleted: 0,
      },
    };
  },
}));

const { createOperationsApp } = await import("@schemavaults/openapi-operations");
const { sessionSchemes } = await import("@/lib/api/auth-schemes");
const { principalFromRouteGuard } = await import("@/lib/api/auth-resolvers/principal-from-route-guard");
const { cancelMyAccountDeletion, getMyAccountDeletion, scheduleMyAccountDeletion } = await import("./operation");

const OPERATIONS = [getMyAccountDeletion, scheduleMyAccountDeletion, cancelMyAccountDeletion];

// Each session scheme resolves the presented token as a verified route guard would.
const authResolvers: AuthResolvers<UserData, AuthServerApiContext> = Object.fromEntries(
  sessionSchemes.map((scheme) => [
    scheme.name,
    async (_c: unknown, _scheme: unknown, context: AuthServerApiContext) =>
      principalFromRouteGuard(context, scheme.name, { user: USER, scope: null, actor: presentedActor }),
  ]),
);

const app = createOperationsApp<AuthServerApiContext, UserData>({
  operations: OPERATIONS,
  authResolvers,
  context: () =>
    ({ db: {}, redis: { client: {} }, environment: "test", debug: false }) as unknown as AuthServerApiContext,
});

function send(method: "GET" | "POST" | "DELETE"): Promise<Response> {
  return Promise.resolve(
    app.request("/api/me/account-deletion", {
      method,
      headers: { Authorization: "Bearer stubbed", "Content-Type": "application/json" },
      ...(method === "POST" ? { body: JSON.stringify({ password: "correct horse battery staple" }) } : {}),
    }),
  );
}

beforeEach(() => {
  presentedActor = null;
  statusLoads = 0;
});

describe("/api/me/account-deletion refuses delegated callers", () => {
  test("GET answers the user's own token", async () => {
    const response = await send("GET");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, data: { blockers: [] } });
    expect(statusLoads).toBe(1);
  });

  test.each([["GET"], ["POST"], ["DELETE"]] as const)(
    "%s refuses a delegated token before the handler runs",
    async (method) => {
      presentedActor = AGENT;
      const response = await send(method);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: "delegated_caller_refused" });
      expect(statusLoads).toBe(0);
    },
  );

  test("every method declares it, so the OpenAPI document says so", () => {
    for (const operation of OPERATIONS) {
      expect(operation.auth).toMatchObject({ delegatedCallers: "refused" });
      expect(operation.responses[403]?.description).toContain("delegated_caller_refused");
    }
  });
});
