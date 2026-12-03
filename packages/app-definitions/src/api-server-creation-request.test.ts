import { describe, expect, test } from "bun:test";
import {
  canonicalApiServerDomain,
  isApiServerBaseUrl,
  MAX_INITIAL_API_SERVER_DOMAINS,
  schemaVaultsApiServerCreationRequestSchema,
} from "./api-server-creation-request";

const API_SERVER = {
  api_server_id: "my-api",
  api_server_name: "My API",
  api_server_description: "",
  created_at: 1,
  public: false,
  hardcoded: false,
} as const;

describe("isApiServerBaseUrl", () => {
  test("accepts http(s) URLs, with a port, a path or a trailing slash", () => {
    expect(isApiServerBaseUrl("https://api.example.com")).toBe(true);
    expect(isApiServerBaseUrl("https://api.example.com/")).toBe(true);
    expect(isApiServerBaseUrl("https://example.com/api")).toBe(true);
    expect(isApiServerBaseUrl("http://localhost:3000")).toBe(true);
    expect(isApiServerBaseUrl("https://API.Example.com:443/v1/")).toBe(true);
  });

  test("refuses queries, fragments, credentials, other schemes and bare hosts", () => {
    expect(isApiServerBaseUrl("api.example.com")).toBe(false);
    expect(isApiServerBaseUrl("https://api.example.com/?")).toBe(false);
    expect(isApiServerBaseUrl("https://api.example.com?a=1")).toBe(false);
    expect(isApiServerBaseUrl("https://api.example.com#x")).toBe(false);
    expect(isApiServerBaseUrl("https://user:pass@api.example.com")).toBe(false);
    expect(isApiServerBaseUrl("ftp://api.example.com")).toBe(false);
    expect(isApiServerBaseUrl("not a url")).toBe(false);
  });
});

describe("canonicalApiServerDomain", () => {
  test("lowercases the origin, drops a default port and one trailing slash, keeps the path", () => {
    expect(canonicalApiServerDomain("https://API.Example.com:443/")).toBe("https://api.example.com");
    expect(canonicalApiServerDomain("https://Example.com/Api/")).toBe("https://example.com/Api");
    expect(canonicalApiServerDomain("http://localhost:3000")).toBe("http://localhost:3000");
    expect(canonicalApiServerDomain("not a url")).toBe("not a url");
  });
});

describe("schemaVaultsApiServerCreationRequestSchema", () => {
  test("accepts a bare API server definition (domains are optional)", () => {
    expect(schemaVaultsApiServerCreationRequestSchema.safeParse(API_SERVER).success).toBe(true);
  });

  test("accepts initial domains, the same one in several environments", () => {
    const parsed = schemaVaultsApiServerCreationRequestSchema.safeParse({
      ...API_SERVER,
      initial_domains: [
        { domain: "https://api.example.com", environment: "production" },
        { domain: "https://api.example.com", environment: "staging" },
        { domain: "https://example.com/api", environment: "production" },
        { domain: "http://localhost:4000", environment: "development" },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  test("refuses domains that are not base URLs, and unknown environments", () => {
    for (const domain of ["api.example.com", "https://api.example.com/?q=1", "https://api.example.com#x"]) {
      const parsed = schemaVaultsApiServerCreationRequestSchema.safeParse({
        ...API_SERVER,
        initial_domains: [{ domain, environment: "production" }],
      });
      expect(parsed.success, domain).toBe(false);
    }
    expect(
      schemaVaultsApiServerCreationRequestSchema.safeParse({
        ...API_SERVER,
        initial_domains: [{ domain: "https://api.example.com", environment: "nowhere" }],
      }).success,
    ).toBe(false);
  });

  test("refuses a domain listed twice for one environment, compared canonically", () => {
    const parsed = schemaVaultsApiServerCreationRequestSchema.safeParse({
      ...API_SERVER,
      initial_domains: [
        { domain: "https://api.example.com", environment: "production" },
        { domain: "https://API.example.com:443/", environment: "production" },
      ],
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path).toEqual(["initial_domains", 1]);
  });

  test("refuses more than the maximum number of domains", () => {
    const initial_domains = Array.from({ length: MAX_INITIAL_API_SERVER_DOMAINS + 1 }, (_, i) => ({
      domain: `https://api${i}.example.com`,
      environment: "production",
    }));
    expect(
      schemaVaultsApiServerCreationRequestSchema.safeParse({ ...API_SERVER, initial_domains }).success,
    ).toBe(false);
  });

  test("refuses unknown keys, as the API server definition does", () => {
    expect(
      schemaVaultsApiServerCreationRequestSchema.safeParse({
        ...API_SERVER,
        domains: ["https://api.example.com"],
      }).success,
    ).toBe(false);
  });
});
