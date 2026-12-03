import { describe, expect, test } from "bun:test";
import {
  apiScopeManifestSchema,
  formatApiScopeManifestIssuePath,
  isApiServerScopesJsonSchemaReference,
  parseApiScopeManifestJson,
} from "./scope-manifest";

const NOTES_READ = { scope: "notes:read", description: "Read your notes." };

describe("isApiServerScopesJsonSchemaReference", () => {
  test("accepts any deployment's manifest JSON Schema URL", () => {
    for (const value of [
      "https://auth.schemavaults.com/json-schema/api-server-scopes.json",
      "https://id.acme.test/json-schema/api-server-scopes.json",
      "http://localhost:6767/json-schema/api-server-scopes.json",
      "https://auth.example.com/json-schema/api-server-scopes.json?v=2#top",
      "  https://auth.example.com/json-schema/api-server-scopes.json  ",
    ]) {
      expect(isApiServerScopesJsonSchemaReference(value), value).toBe(true);
    }
  });

  test("accepts a local copy of the schema by its file name", () => {
    for (const value of [
      "api-server-scopes.json",
      "./api-server-scopes.json",
      "../schemas/api-server-scopes.json",
      "file:///home/me/schemas/api-server-scopes.json",
    ]) {
      expect(isApiServerScopesJsonSchemaReference(value), value).toBe(true);
    }
  });

  test("refuses other schemas and non-URL references", () => {
    for (const value of [
      "",
      "https://json.schemastore.org/package.json",
      "https://json-schema.org/draft/2020-12/schema",
      "https://auth.schemavaults.com/json-schema/api-server-scopes.json.bak",
      "https://auth.schemavaults.com/json-schema/my-api-server-scopes.json",
      "https://auth.schemavaults.com/json-schema/",
      "urn:example:api-server-scopes.json",
      "javascript:alert(1)//api-server-scopes.json",
      "C:\\schemas\\api-server-scopes.json",
    ]) {
      expect(isApiServerScopesJsonSchemaReference(value), value).toBe(false);
    }
  });
});

describe("apiScopeManifestSchema", () => {
  test("keeps the sync request's rules: strict, no repeated values, trimmed descriptions", () => {
    expect(apiScopeManifestSchema.safeParse({ scopes: [], extra: true }).success).toBe(false);
    expect(apiScopeManifestSchema.safeParse({ scopes: [NOTES_READ, NOTES_READ] }).success).toBe(false);
    expect(
      apiScopeManifestSchema.parse({ scopes: [{ scope: "notes:read", description: "  Read your notes. " }] }),
    ).toEqual({ scopes: [NOTES_READ] });
  });

  test("leaves $schema optional and checks it loosely when present", () => {
    expect(apiScopeManifestSchema.safeParse({ scopes: [NOTES_READ] }).success).toBe(true);
    expect(
      apiScopeManifestSchema.safeParse({
        $schema: "https://id.acme.test/json-schema/api-server-scopes.json",
        scopes: [NOTES_READ],
      }).success,
    ).toBe(true);
    const refused = apiScopeManifestSchema.safeParse({
      $schema: "https://json.schemastore.org/package.json",
      scopes: [NOTES_READ],
    });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((issue) => issue.path)).toEqual([["$schema"]]);
  });
});

describe("formatApiScopeManifestIssuePath", () => {
  test("formats keys with dots and indices with brackets", () => {
    expect(formatApiScopeManifestIssuePath([])).toBe("");
    expect(formatApiScopeManifestIssuePath(["$schema"])).toBe("$schema");
    expect(formatApiScopeManifestIssuePath(["scopes", 2, "description"])).toBe("scopes[2].description");
  });
});

describe("parseApiScopeManifestJson", () => {
  test("parses a manifest written for another deployment as it is", () => {
    const result = parseApiScopeManifestJson(
      JSON.stringify(
        {
          $schema: "https://auth.schemavaults.com/json-schema/api-server-scopes.json",
          scopes: [NOTES_READ, { scope: "notes:write", description: "Edit your notes.", allow_dynamic_clients: false }],
        },
        null,
        2,
      ),
    );
    expect(result).toEqual({
      success: true,
      manifest: {
        $schema: "https://auth.schemavaults.com/json-schema/api-server-scopes.json",
        scopes: [NOTES_READ, { scope: "notes:write", description: "Edit your notes.", allow_dynamic_clients: false }],
      },
    });
  });

  test("tolerates a byte order mark and surrounding whitespace", () => {
    const result = parseApiScopeManifestJson(`\uFEFF\n  ${JSON.stringify({ scopes: [NOTES_READ] })}\n`);
    expect(result.success).toBe(true);
  });

  test("reports an empty paste, invalid JSON and documents that are not objects", () => {
    const messages = (text: string): string[] => {
      const result = parseApiScopeManifestJson(text);
      if (result.success) throw new Error(`Expected ${JSON.stringify(text)} to fail`);
      expect(result.issues.every((issue) => issue.path === "")).toBe(true);
      return result.issues.map((issue) => issue.message);
    };
    expect(messages("   ")[0]).toContain("Paste the contents");
    expect(messages("{ scopes: [] }")[0]).toStartWith("Not valid JSON:");
    expect(messages(JSON.stringify([NOTES_READ]))[0]).toContain('wrap the list as { "scopes": [...] }');
    expect(messages("42")[0]).toContain('JSON object with a "scopes" list');
    expect(messages("null")[0]).toContain('JSON object with a "scopes" list');
  });

  test("reports every schema violation with its path", () => {
    const result = parseApiScopeManifestJson(
      JSON.stringify({
        $schema: "https://json.schemastore.org/package.json",
        scopes: [
          { scope: "openid", description: "Reserved." },
          { scope: "notes:read", description: "" },
          { scope: "notes:read", description: "Twice." },
        ],
        name: "not-a-manifest",
      }),
    );
    if (result.success) throw new Error("Expected the manifest to be refused");
    expect(result.issues.map((issue) => issue.path).sort()).toEqual(
      ["", "$schema", "scopes[0].scope", "scopes[1].description", "scopes[2].scope"].sort(),
    );
  });

  test("reports a missing scopes list", () => {
    const result = parseApiScopeManifestJson(
      JSON.stringify({ $schema: "https://auth.schemavaults.com/json-schema/api-server-scopes.json" }),
    );
    if (result.success) throw new Error("Expected the manifest to be refused");
    expect(result.issues.map((issue) => issue.path)).toEqual(["scopes"]);
  });
});
