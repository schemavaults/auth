import { describe, expect, test } from "bun:test";
import type { ISchemaVaultsAuthClientAdapter } from "@/types/ISchemaVaultsAuthClientAdapter";
import type { SchemaVaultsApiServerCreationRequest } from "@schemavaults/app-definitions";
import { createApiServer } from "./create-api-server";

const AUTH_SERVER = "https://auth.example.com";

const API_SERVER: SchemaVaultsApiServerCreationRequest = {
  api_server_id: "notes-api",
  api_server_name: "Notes API",
  api_server_description: "",
  created_at: 1,
  public: false,
  hardcoded: false,
};

const DOMAIN = {
  api_server_domain_ref_id: "6f1c1f4e-8a39-4c43-9b3e-2f0d6a1d6a10",
  api_server_id: "notes-api",
  domain: "https://api.example.com",
  environment: "production",
  created_at: 1,
  hardcoded: false,
} as const;

const VERIFICATION = {
  api_server_domain_ref_id: DOMAIN.api_server_domain_ref_id,
  verified: false,
  verified_at: null,
  verification_method: null,
  dns_txt_record: {
    name: "_schemavaults-auth-domain-verification.api.example.com",
    value: "schemavaults-auth-domain-verification=0123456789abcdef0123456789abcdef",
  },
} as const;

type FetchInit = Parameters<ISchemaVaultsAuthClientAdapter["fetch"]>[1];

interface RecordedRequest {
  url: string;
  body: unknown;
}

function adapterAnswering(
  response: Response,
  requests: RecordedRequest[] = [],
): ISchemaVaultsAuthClientAdapter {
  return {
    fetch: async (url: string, init?: FetchInit): Promise<Response> => {
      requests.push({ url, body: JSON.parse(String(init?.body)) });
      return response;
    },
  } as unknown as ISchemaVaultsAuthClientAdapter;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("createApiServer", () => {
  test("sends the initial domains and returns the registered domains with their verification state", async () => {
    const requests: RecordedRequest[] = [];
    const created = await createApiServer({
      adapter: adapterAnswering(
        jsonResponse(200, {
          success: true,
          message: "ok",
          resource_id: API_SERVER.api_server_id,
          domains: [DOMAIN],
          domain_verifications: [VERIFICATION],
        }),
        requests,
      ),
      auth_server_uri: AUTH_SERVER,
      api_server_definition: {
        ...API_SERVER,
        initial_domains: [{ domain: "https://API.example.com/", environment: "production" }],
      },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(`${AUTH_SERVER}/api/apis`);
    expect((requests[0]?.body as { initial_domains: unknown }).initial_domains).toEqual([
      { domain: "https://API.example.com/", environment: "production" },
    ]);
    expect(created).toEqual({
      api_server_id: "notes-api",
      domains: [DOMAIN],
      domain_verifications: [VERIFICATION],
    });
  });

  test("tolerates an auth server that predates initial domains", async () => {
    const created = await createApiServer({
      adapter: adapterAnswering(
        jsonResponse(200, { success: true, message: "ok", resource_id: API_SERVER.api_server_id }),
      ),
      auth_server_uri: AUTH_SERVER,
      api_server_definition: API_SERVER,
    });
    expect(created).toEqual({ api_server_id: "notes-api", domains: [], domain_verifications: [] });
  });

  test("refuses an invalid initial domain without sending a request", async () => {
    const requests: RecordedRequest[] = [];
    await expect(
      createApiServer({
        adapter: adapterAnswering(jsonResponse(200, { success: true }), requests),
        auth_server_uri: AUTH_SERVER,
        api_server_definition: {
          ...API_SERVER,
          initial_domains: [{ domain: "https://api.example.com/?q=1", environment: "production" }],
        },
      }),
    ).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });

  test("throws the server's message for a refused API server (e.g. a 409 conflict)", async () => {
    const message = "An API server with this ID already exists";
    await expect(
      createApiServer({
        adapter: adapterAnswering(jsonResponse(409, { success: false, message })),
        auth_server_uri: AUTH_SERVER,
        api_server_definition: API_SERVER,
      }),
    ).rejects.toThrow(message);
  });

  test("falls back to the status code when the error body has no message", async () => {
    await expect(
      createApiServer({
        adapter: adapterAnswering(new Response("Bad gateway", { status: 502 })),
        auth_server_uri: AUTH_SERVER,
        api_server_definition: API_SERVER,
      }),
    ).rejects.toThrow("Failed to create API server: 502");
  });
});
