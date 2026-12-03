import {
  API_SERVER_SCOPES_JSON_SCHEMA_PATH,
  MAX_API_SCOPES_PER_API_SERVER,
  type ApiServerScopeSyncResult,
} from "@schemavaults/auth-common";
import { requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import {
  ApiScopeManifest,
  SyncApiServerScopesResponse,
  apiServerParams,
  scopeSyncDryRunQuery,
} from "@/lib/api/domain-schemas/apis";
import { ErrorResponse, sessionErrorResponses, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { syncApiServerScopes as syncScopes } from "@/lib/auth-db/apis";
import captureServerException from "@/lib/captureServerException";
import { ConflictError } from "@/lib/error/ConflictError";
import { MANAGE_SCOPES_AUTH_NOTES, SCOPES_ROUTE, loadApiServerForScopes } from "./scope-access";

/**
 * Imports a scope manifest (an `api-scopes.json` file pasted into the
 * console): the same additive sync a resource server runs with its JWKS
 * access key (`PUT /api/resource-server/apis/{api_server_id}/scopes`), for
 * a person who manages the API server.
 */
export const syncApiServerScopes = defineOperation({
  method: "put",
  path: SCOPES_ROUTE,
  summary: "Import a scope manifest",
  description: `Brings the API server's scopes in line with a scope manifest (the contents of an \`api-scopes.json\` file, as \`auth-server-sdk sync-scopes\` syncs it), in one transaction: scopes the manifest adds are created (with the caller as \`created_by\`), and a listed scope whose description differs, or whose \`allow_dynamic_clients\` differs when the entry gives it, is updated. Nothing is ever deleted: deleting a scope drops users' consents and the per-app allowances set for it, so the scopes the manifest leaves out come back as \`not_in_manifest\` and are deleted one by one (\`DELETE ${SCOPES_ROUTE}/{api_server_scope_id}\`). With \`dry_run=true\` the same diff is computed and nothing is written, to preview an import. The manifest's \`$schema\` may name the \`${API_SERVER_SCOPES_JSON_SCHEMA_PATH}\` of any auth server deployment, so a manifest written for another (white-label) deployment is imported as it is. Any invalid entry refuses the whole manifest (400), and one that would take the API server over ${MAX_API_SCOPES_PER_API_SERVER} scopes is refused with 409. Hardcoded API servers cannot define scopes.`,
  tags: [API_TAGS.apis],
  auth: requireAuth({ schemes: sessionSchemes, notes: MANAGE_SCOPES_AUTH_NOTES }),
  request: {
    params: apiServerParams,
    query: scopeSyncDryRunQuery,
    body: { lenientContentType: true, schema: ApiScopeManifest },
  },
  responses: {
    200: { description: "What the import did (or would do)", schema: SyncApiServerScopesResponse },
    // 400: an invalid manifest (an invalid or reserved scope value, a missing or
    // over-long description, a repeated value, more than 100 entries, an unknown
    // key, a `$schema` naming another schema), or a hardcoded API server
    ...validationErrorResponse,
    ...sessionErrorResponses,
    404: { description: "No such API server", schema: ErrorResponse },
    409: {
      description: `Creating the missing scopes would take the API server over ${MAX_API_SCOPES_PER_API_SERVER} scopes (\`too_many_scopes\`)`,
      schema: ErrorResponse,
    },
    500: { description: "Failed to import the manifest", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db } = ctx.context;
    const { api_server_id } = ctx.params;
    const dry_run: boolean = ctx.query.dry_run === "true";

    const access = await loadApiServerForScopes(db, user, api_server_id, "manage");
    if (!access.ok) {
      if (access.status === 404) return ctx.json(404, { success: false, message: access.message });
      if (access.status === 400) return ctx.json(400, { success: false, message: access.message });
      return ctx.json(403, { success: false, message: access.message });
    }

    let result: ApiServerScopeSyncResult | null;
    try {
      result = await syncScopes(db, {
        api_server_id,
        scopes: ctx.body.scopes,
        dry_run,
        created_by: user.uid,
      });
    } catch (e: unknown) {
      if (e instanceof ConflictError) {
        return ctx.json(409, { success: false, error: "too_many_scopes", message: e.message });
      }
      await captureServerException(db, e, {
        op_name: "PUT_sync_api_server_scopes",
        route: SCOPES_ROUTE,
        uid: user.uid,
        context: { api_server_id, dry_run, scopes: ctx.body.scopes.length },
      });
      return ctx.json(500, { success: false, message: "Failed to import the scope manifest" });
    }
    if (!result) {
      // Deleted between the access check and the sync.
      return ctx.json(404, { success: false, message: "API server not found" });
    }

    return ctx.json(200, { success: true, data: result }, { headers: { "Cache-Control": "no-store" } });
  },
});
