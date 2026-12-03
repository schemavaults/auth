import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { AuthResolvers } from "@schemavaults/openapi-operations";
import type { ApiServerScopeSyncResult, UserData } from "@schemavaults/auth-common";
import type { AuthServerApiContext } from "@/lib/api/context";
import type { SyncApiServerScopesOptions } from "@/lib/auth-db/apis/api-server-scopes";

// The operation's imports pull in the `server-only` marker, which throws
// outside a React Server Components bundle.
mock.module("server-only", () => ({}));

const API_SERVER_ID = "notes-api";
const ROUTE = `/api/apis/${API_SERVER_ID}/scopes`;
const OTHER_DEPLOYMENT_SCHEMA = "https://auth.schemavaults.com/json-schema/api-server-scopes.json";

type AccessResult =
  | { ok: true; apiServer: object }
  | { ok: false; status: 400 | 403 | 404; message: string };

interface Recorded {
  access: { api_server_id: string; access: string }[];
  syncs: SyncApiServerScopesOptions[];
  errors: Record<string, unknown>[];
}

const recorded: Recorded = { access: [], syncs: [], errors: [] };
// Module mocks last for the whole `bun test` process, so outside this file's
// tests the stubs below hand over to the real functions (other test files,
// e.g. the resource-server sync's, use them).
let stubbed = false;
let accessResult: AccessResult = { ok: true, apiServer: {} };
let syncOutcome: () => ApiServerScopeSyncResult | null = () => resultFor(false);

function resultFor(dry_run: boolean): ApiServerScopeSyncResult {
  return {
    api_server_id: API_SERVER_ID,
    dry_run,
    created: [{ scope: "notes:read", description: "Read your notes.", allow_dynamic_clients: true }],
    updated: [],
    unchanged: [],
    not_in_manifest: [],
  };
}

// The API server exists and the caller manages it unless a test says
// otherwise (the access rule itself is covered by the E2E suite).
const scopeAccess = await import("./scope-access");
const realLoadApiServerForScopes = scopeAccess.loadApiServerForScopes;
mock.module("./scope-access", () => ({
  ...scopeAccess,
  loadApiServerForScopes: async (
    ...args: Parameters<typeof realLoadApiServerForScopes>
  ): ReturnType<typeof realLoadApiServerForScopes> => {
    if (!stubbed) return await realLoadApiServerForScopes(...args);
    const [, , api_server_id, access] = args;
    recorded.access.push({ api_server_id, access });
    return accessResult as Awaited<ReturnType<typeof realLoadApiServerForScopes>>;
  },
}));

const { ConflictError } = await import("@/lib/error/ConflictError");
const authDbApis = await import("@/lib/auth-db/apis");
const realSyncApiServerScopes = authDbApis.syncApiServerScopes;
mock.module("@/lib/auth-db/apis", () => ({
  ...authDbApis,
  syncApiServerScopes: async (
    ...args: Parameters<typeof realSyncApiServerScopes>
  ): ReturnType<typeof realSyncApiServerScopes> => {
    if (!stubbed) return await realSyncApiServerScopes(...args);
    recorded.syncs.push(args[1] as SyncApiServerScopesOptions);
    return syncOutcome();
  },
}));

/** Just enough of Kysely: ERRORS inserts are recorded. */
function fakeDb(): unknown {
  return {
    insertInto: (table: string) => ({
      values: (row: Record<string, unknown>) => ({
        execute: async () => {
          if (table === "errors") recorded.errors.push(row);
        },
      }),
    }),
  };
}

const USER = {
  uid: "6f1c1f4e-8a39-4c43-9b3e-2f0d6a1d6a10",
  email: "owner@example.com",
  admin: false,
} as unknown as UserData;

async function app() {
  const { createOperationsApp } = await import("@schemavaults/openapi-operations");
  const { sessionSchemes } = await import("@/lib/api/auth-schemes");
  const { syncApiServerScopes } = await import("./sync.operation");
  const authResolvers: AuthResolvers<UserData, AuthServerApiContext> = Object.fromEntries(
    sessionSchemes.map((scheme) => [
      scheme.name,
      async () => ({ scheme: scheme.name, user: USER, isAdmin: false, scope: null }),
    ]),
  );
  return createOperationsApp<AuthServerApiContext, UserData>({
    operations: [syncApiServerScopes],
    authResolvers,
    context: () => ({ db: fakeDb(), environment: "test", debug: false }) as unknown as AuthServerApiContext,
  });
}

async function put(body: unknown, { dry_run }: { dry_run?: boolean } = {}): Promise<Response> {
  return await (await app()).request(`${ROUTE}${dry_run ? "?dry_run=true" : ""}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: "Bearer stubbed" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  stubbed = true;
  recorded.access = [];
  recorded.syncs = [];
  recorded.errors = [];
  accessResult = { ok: true, apiServer: {} };
  syncOutcome = () => resultFor(false);
});

afterAll(() => {
  stubbed = false;
});

describe("PUT /api/apis/{api_server_id}/scopes (import a scope manifest)", () => {
  test("syncs a manifest written for another deployment as the caller, after checking manage access", async () => {
    const response = await put({
      $schema: OTHER_DEPLOYMENT_SCHEMA,
      scopes: [{ scope: "notes:read", description: "  Read your notes. " }],
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ success: true, data: resultFor(false) });
    expect(recorded.access).toEqual([{ api_server_id: API_SERVER_ID, access: "manage" }]);
    expect(recorded.syncs).toEqual([
      {
        api_server_id: API_SERVER_ID,
        scopes: [{ scope: "notes:read", description: "Read your notes." }],
        dry_run: false,
        created_by: USER.uid,
      },
    ]);
  });

  test("passes dry_run through", async () => {
    syncOutcome = () => resultFor(true);
    const response = await put({ scopes: [{ scope: "notes:read", description: "Read your notes." }] }, { dry_run: true });
    expect(response.status).toBe(200);
    expect(recorded.syncs.map((sync) => sync.dry_run)).toEqual([true]);
  });

  test("refuses a manifest whose $schema names another schema before syncing anything", async () => {
    const response = await put({
      $schema: "https://json.schemastore.org/package.json",
      scopes: [{ scope: "notes:read", description: "Read your notes." }],
    });
    expect(response.status).toBe(400);
    expect(recorded.syncs).toEqual([]);
  });

  test("refuses an invalid manifest before syncing anything", async () => {
    for (const body of [
      { scopes: [{ scope: "openid", description: "Reserved." }] },
      { scopes: [{ scope: "notes:read", description: "Once." }, { scope: "notes:read", description: "Twice." }] },
      { scopes: [], name: "package" },
      [{ scope: "notes:read", description: "Read your notes." }],
    ]) {
      const response = await put(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect(recorded.syncs).toEqual([]);
  });

  test("answers the access check's refusals without syncing", async () => {
    for (const [status, message] of [
      [403, "You must be an admin or organization owner/admin to manage this API server's scopes"],
      [404, "API server not found"],
      [400, "Hardcoded API servers cannot define API scopes"],
    ] as const) {
      accessResult = { ok: false, status, message };
      const response = await put({ scopes: [] });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ success: false, message });
    }
    expect(recorded.syncs).toEqual([]);
  });

  test("answers 409 too_many_scopes when the import would exceed the limit", async () => {
    syncOutcome = () => {
      throw new ConflictError("An API server cannot define more than 100 scopes");
    };
    const response = await put({ scopes: [{ scope: "notes:read", description: "Read your notes." }] });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      success: false,
      error: "too_many_scopes",
      message: "An API server cannot define more than 100 scopes",
    });
    expect(recorded.errors).toEqual([]);
  });

  test("answers 404 when the API server disappeared before the sync", async () => {
    syncOutcome = () => null;
    const response = await put({ scopes: [] });
    expect(response.status).toBe(404);
  });

  test("records an unexpected failure and answers 500", async () => {
    syncOutcome = () => {
      throw new Error("connection reset");
    };
    const response = await put({ scopes: [{ scope: "notes:read", description: "Read your notes." }] });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ success: false, message: "Failed to import the scope manifest" });
    expect(recorded.errors).toHaveLength(1);
  });
});
