import { describe, expect, test } from "bun:test";
import type { ISchemaVaultsAuthClientAdapter } from "@/types/ISchemaVaultsAuthClientAdapter";
import { syncApiServerScopes } from "./api-server-scopes";

const AUTH_SERVER = "https://id.acme.test";
const API_SERVER_ID = "notes-api";
const URL = `${AUTH_SERVER}/api/apis/${API_SERVER_ID}/scopes`;
// Written for another deployment than the one it is imported into.
const OTHER_DEPLOYMENT_SCHEMA = "https://auth.schemavaults.com/json-schema/api-server-scopes.json";

type FetchInit = Parameters<typeof fetch>[1];

function recordingAdapter(response: Response): {
  adapter: ISchemaVaultsAuthClientAdapter;
  requests: { url: string; init: FetchInit }[];
} {
  const requests: { url: string; init: FetchInit }[] = [];
  const adapter = {
    fetch: async (url: string, init?: FetchInit): Promise<Response> => {
      requests.push({ url, init });
      return response;
    },
  } as unknown as ISchemaVaultsAuthClientAdapter;
  return { adapter, requests };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function syncResult(dry_run: boolean) {
  return {
    api_server_id: API_SERVER_ID,
    dry_run,
    created: [{ scope: "notes:read", description: "Read your notes.", allow_dynamic_clients: true }],
    updated: [],
    unchanged: [],
    not_in_manifest: [{ scope: "legacy:all", description: "Everything." }],
  };
}

describe("syncApiServerScopes", () => {
  test("PUTs the manifest as it is, $schema of another deployment included", async () => {
    const { adapter, requests } = recordingAdapter(jsonResponse(200, { success: true, data: syncResult(false) }));
    const manifest = {
      $schema: OTHER_DEPLOYMENT_SCHEMA,
      scopes: [{ scope: "notes:read", description: "Read your notes." }],
    };
    const result = await syncApiServerScopes({
      adapter,
      auth_server_uri: AUTH_SERVER,
      api_server_id: API_SERVER_ID,
      manifest,
    });
    expect(result).toEqual(syncResult(false));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(URL);
    expect(requests[0]?.init?.method).toBe("PUT");
    expect(requests[0]?.init?.credentials).toBe("include");
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual(manifest);
  });

  test("previews with ?dry_run=true", async () => {
    const { adapter, requests } = recordingAdapter(jsonResponse(200, { success: true, data: syncResult(true) }));
    const result = await syncApiServerScopes({
      adapter,
      auth_server_uri: AUTH_SERVER,
      api_server_id: API_SERVER_ID,
      manifest: { scopes: [{ scope: "notes:read", description: "Read your notes." }] },
      dry_run: true,
    });
    expect(result.dry_run).toBe(true);
    expect(requests[0]?.url).toBe(`${URL}?dry_run=true`);
  });

  test("refuses an invalid manifest locally, without a request", async () => {
    for (const manifest of [
      { $schema: "https://json.schemastore.org/package.json", scopes: [] },
      { scopes: [{ scope: "openid", description: "Reserved." }] },
    ]) {
      const { adapter, requests } = recordingAdapter(jsonResponse(200, {}));
      await expect(
        syncApiServerScopes({ adapter, auth_server_uri: AUTH_SERVER, api_server_id: API_SERVER_ID, manifest }),
      ).rejects.toThrow();
      expect(requests).toHaveLength(0);
    }
  });

  test("throws the server's message on failure", async () => {
    const { adapter } = recordingAdapter(
      jsonResponse(409, {
        success: false,
        error: "too_many_scopes",
        message: "An API server cannot define more than 100 scopes",
      }),
    );
    await expect(
      syncApiServerScopes({
        adapter,
        auth_server_uri: AUTH_SERVER,
        api_server_id: API_SERVER_ID,
        manifest: { scopes: [{ scope: "notes:read", description: "Read your notes." }] },
      }),
    ).rejects.toThrow("Failed to import the scope manifest: An API server cannot define more than 100 scopes");
  });
});
