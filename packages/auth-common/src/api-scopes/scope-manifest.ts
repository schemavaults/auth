/**
 * Scope manifests pasted (or uploaded) on the dashboard: the contents of an
 * `api-scopes.json` file, the same document a resource server syncs with
 * `auth-server-sdk sync-scopes`, sent to the console's
 * `PUT /api/apis/{api_server_id}/scopes`.
 *
 * The one rule beyond {@link syncApiServerScopesRequestSchema} is a loose
 * check of `$schema`: a manifest usually names the JSON Schema of the auth
 * server it was written for, which need not be the deployment it is pasted
 * into (white-label deployments each serve the schema on their own host),
 * so any host is accepted as long as the reference names an
 * `api-server-scopes.json` schema. That catches the paste of an unrelated
 * JSON file (a `package.json`, a `tsconfig.json`, ...) without tying
 * manifests to one deployment.
 */

import { z } from "zod";
import { API_SERVER_SCOPES_JSON_SCHEMA_PATH, syncApiServerScopesRequestSchema } from "./scope-sync";

/** File name of the manifest JSON Schema: the last segment of {@link API_SERVER_SCOPES_JSON_SCHEMA_PATH}. */
export const API_SERVER_SCOPES_JSON_SCHEMA_FILE_NAME = "api-server-scopes.json" as const;

// Only resolves relative references; never fetched.
const RELATIVE_REFERENCE_BASE = "https://manifest.invalid/";
const SCHEMA_REFERENCE_PROTOCOLS: ReadonlySet<string> = new Set(["https:", "http:", "file:"]);

/**
 * Whether a manifest's `$schema` names the API scope manifest JSON Schema
 * of some auth server: an `http(s):` URL on any host whose path ends in
 * `/api-server-scopes.json` (every deployment serves it at
 * {@link API_SERVER_SCOPES_JSON_SCHEMA_PATH}), or a relative / `file:`
 * reference to a local copy with that name. The query and fragment are
 * ignored.
 */
export function isApiServerScopesJsonSchemaReference(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value.trim(), RELATIVE_REFERENCE_BASE);
  } catch {
    return false;
  }
  if (!SCHEMA_REFERENCE_PROTOCOLS.has(url.protocol)) return false;
  return url.pathname.endsWith(`/${API_SERVER_SCOPES_JSON_SCHEMA_FILE_NAME}`);
}

/**
 * A scope manifest as the dashboard accepts it: a
 * {@link syncApiServerScopesRequestSchema} body whose optional `$schema`,
 * when present, names an `api-server-scopes.json` schema on any host
 * ({@link isApiServerScopesJsonSchemaReference}).
 */
export const apiScopeManifestSchema = syncApiServerScopesRequestSchema.extend({
  $schema: z
    .string()
    .refine(isApiServerScopesJsonSchemaReference, {
      message: `Expected the URL of an auth server's API scope manifest JSON Schema (ending in ${API_SERVER_SCOPES_JSON_SCHEMA_PATH}, on any host); this file names another schema`,
    })
    .optional()
    .meta({
      description: `URL of the manifest's JSON Schema. Any auth server's \`${API_SERVER_SCOPES_JSON_SCHEMA_PATH}\` (or a local copy named \`${API_SERVER_SCOPES_JSON_SCHEMA_FILE_NAME}\`) is accepted; nothing else about it is used.`,
    }),
});

export type ApiScopeManifest = z.infer<typeof apiScopeManifestSchema>;
export type ApiScopeManifestInput = z.input<typeof apiScopeManifestSchema>;

/** A problem found in a pasted manifest. */
export interface ApiScopeManifestIssue {
  /** Where in the document, e.g. `scopes[2].description`; empty for the document itself. */
  path: string;
  message: string;
}

export type ApiScopeManifestParseResult =
  | { success: true; manifest: ApiScopeManifest }
  | { success: false; issues: ApiScopeManifestIssue[] };

/** `["scopes", 2, "description"]` → `scopes[2].description`. */
export function formatApiScopeManifestIssuePath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((formatted, segment) => {
    if (typeof segment === "number") return `${formatted}[${segment}]`;
    const key = String(segment);
    return formatted ? `${formatted}.${key}` : key;
  }, "");
}

function failure(message: string, path = ""): ApiScopeManifestParseResult {
  return { success: false, issues: [{ path, message }] };
}

/**
 * Parses the text of an `api-scopes.json` manifest (as pasted into the
 * dashboard) and validates it with {@link apiScopeManifestSchema}. Never
 * throws: an empty text, invalid JSON, a document that is not an object
 * and every schema violation come back as issues.
 */
export function parseApiScopeManifestJson(text: string): ApiScopeManifestParseResult {
  // trim() also strips a leading byte order mark (U+FEFF is whitespace to it).
  const source: string = text.trim();
  if (!source) {
    return failure("Paste the contents of a scope manifest (an api-scopes.json file)");
  }

  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch (e: unknown) {
    return failure(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (Array.isArray(json)) {
    return failure('A manifest is a JSON object with a "scopes" list; wrap the list as { "scopes": [...] }');
  }
  if (typeof json !== "object" || json === null) {
    return failure('A manifest is a JSON object with a "scopes" list');
  }

  const parsed = apiScopeManifestSchema.safeParse(json);
  if (!parsed.success) {
    return {
      success: false,
      issues: parsed.error.issues.map((issue) => ({
        path: formatApiScopeManifestIssuePath(issue.path),
        message: issue.message,
      })),
    };
  }
  return { success: true, manifest: parsed.data };
}
