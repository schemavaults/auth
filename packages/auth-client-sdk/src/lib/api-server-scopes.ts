import type { ISchemaVaultsAuthClientAdapter } from "@/types/ISchemaVaultsAuthClientAdapter";
import {
  apiServerIdSchema,
  appIdSchema,
  type ApiServerId,
  type AppId,
} from "@schemavaults/app-definitions";
import {
  apiScopeManifestSchema,
  apiServerScopeSchema,
  apiServerScopeSyncResultSchema,
  appApiScopePolicySchema,
  createApiServerScopeRequestSchema,
  updateApiServerScopeRequestSchema,
  updateAppApiConnectionFirstPartyRequestSchema,
  updateAppApiScopePolicyRequestSchema,
  type ApiScopeManifestInput,
  type ApiServerScope,
  type ApiServerScopeSyncResult,
  type AppApiScopePolicy,
  type CreateApiServerScopeRequest,
  type UpdateApiServerScopeRequest,
  type UpdateAppApiScopePolicyRequest,
} from "@schemavaults/auth-common";
import { z } from "zod";

/**
 * API scopes: the OAuth 2.0 scope values an API server defines for itself
 * (`/api/apis/[api_server_id]/scopes`). Clients request them with the API
 * server as the RFC 8707 `resource` of their authorization request (e.g.
 * `login({ scope: "openid notes:read", resource: "my-notes-api" })`).
 */

interface IApiServerScopesRequestOpts {
  adapter: ISchemaVaultsAuthClientAdapter;
  auth_server_uri: string;
  api_server_id: ApiServerId;
}

function scopesUrl(auth_server_uri: string, api_server_id: ApiServerId, api_server_scope_id?: string): string {
  const base = `${auth_server_uri}/api/apis/${encodeURIComponent(api_server_id)}/scopes`;
  return api_server_scope_id
    ? `${base}/${encodeURIComponent(api_server_scope_id)}`
    : base;
}

async function readFailureMessage(response: Response, action: string): Promise<never> {
  const body: unknown = await response.json().catch(() => null);
  const message =
    typeof body === "object" &&
    body !== null &&
    typeof (body as { message?: unknown }).message === "string"
      ? (body as { message: string }).message
      : `${response.status}`;
  throw new Error(`Failed to ${action}: ${message}`);
}

const scopeResponseSchema = z
  .object({ success: z.literal(true), scope: apiServerScopeSchema })
  .loose();

/** `GET /api/apis/[api_server_id]/scopes`: the scopes the API server defines. */
export async function listApiServerScopes({
  adapter,
  auth_server_uri,
  api_server_id,
}: IApiServerScopesRequestOpts): Promise<ApiServerScope[]> {
  await apiServerIdSchema.parseAsync(api_server_id);
  const response = await adapter.fetch(scopesUrl(auth_server_uri, api_server_id), {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) {
    return await readFailureMessage(response, "list API server scopes");
  }
  const parsed = z
    .object({ success: z.literal(true), list: z.array(apiServerScopeSchema) })
    .loose()
    .safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("API server scopes response was malformed", { cause: parsed.error });
  }
  return parsed.data.list;
}

/**
 * `POST /api/apis/[api_server_id]/scopes`: defines a new scope. Requires
 * management access to the API server.
 */
export async function createApiServerScope({
  adapter,
  auth_server_uri,
  api_server_id,
  scope,
}: IApiServerScopesRequestOpts & { scope: CreateApiServerScopeRequest }): Promise<ApiServerScope> {
  await apiServerIdSchema.parseAsync(api_server_id);
  const body = await createApiServerScopeRequestSchema.parseAsync(scope);
  const response = await adapter.fetch(scopesUrl(auth_server_uri, api_server_id), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  if (!response.ok) {
    return await readFailureMessage(response, "define API scope");
  }
  const parsed = scopeResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("API scope creation response was malformed", { cause: parsed.error });
  }
  return parsed.data.scope;
}

/**
 * `PATCH /api/apis/[api_server_id]/scopes/[api_server_scope_id]`: changes a
 * scope's description (the value is immutable). Requires management access.
 */
export async function updateApiServerScope({
  adapter,
  auth_server_uri,
  api_server_id,
  api_server_scope_id,
  update,
}: IApiServerScopesRequestOpts & {
  api_server_scope_id: string;
  update: UpdateApiServerScopeRequest;
}): Promise<ApiServerScope> {
  await apiServerIdSchema.parseAsync(api_server_id);
  const body = await updateApiServerScopeRequestSchema.parseAsync(update);
  const response = await adapter.fetch(
    scopesUrl(auth_server_uri, api_server_id, api_server_scope_id),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "include",
    },
  );
  if (!response.ok) {
    return await readFailureMessage(response, "update API scope");
  }
  const parsed = scopeResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("API scope update response was malformed", { cause: parsed.error });
  }
  return parsed.data.scope;
}

/**
 * `DELETE /api/apis/[api_server_id]/scopes/[api_server_scope_id]`. Requires
 * management access to the API server.
 */
export async function deleteApiServerScope({
  adapter,
  auth_server_uri,
  api_server_id,
  api_server_scope_id,
}: IApiServerScopesRequestOpts & { api_server_scope_id: string }): Promise<void> {
  await apiServerIdSchema.parseAsync(api_server_id);
  const response = await adapter.fetch(
    scopesUrl(auth_server_uri, api_server_id, api_server_scope_id),
    { method: "DELETE", credentials: "include" },
  );
  if (!response.ok) {
    await readFailureMessage(response, "delete API scope");
  }
}

const syncResponseSchema = z
  .object({ success: z.literal(true), data: apiServerScopeSyncResultSchema })
  .loose();

/**
 * `PUT /api/apis/[api_server_id]/scopes`: imports a scope manifest (the
 * contents of an `api-scopes.json` file): creates the scopes it adds and
 * updates the ones whose description (or given `allow_dynamic_clients`)
 * changed, never deleting any (`not_in_manifest` lists the scopes it
 * leaves out). `dry_run` reports the same without writing. The manifest's
 * `$schema` may name any auth server's manifest JSON Schema. Requires
 * management access to the API server.
 */
export async function syncApiServerScopes({
  adapter,
  auth_server_uri,
  api_server_id,
  manifest,
  dry_run = false,
}: IApiServerScopesRequestOpts & {
  manifest: ApiScopeManifestInput;
  dry_run?: boolean;
}): Promise<ApiServerScopeSyncResult> {
  await apiServerIdSchema.parseAsync(api_server_id);
  const body = await apiScopeManifestSchema.parseAsync(manifest);
  const url = `${scopesUrl(auth_server_uri, api_server_id)}${dry_run ? "?dry_run=true" : ""}`;
  const response = await adapter.fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  if (!response.ok) {
    return await readFailureMessage(
      response,
      dry_run ? "preview the scope manifest import" : "import the scope manifest",
    );
  }
  const parsed = syncResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("Scope manifest import response was malformed", { cause: parsed.error });
  }
  return parsed.data.data;
}

function scopePolicyUrl(auth_server_uri: string, api_server_id: ApiServerId, client_app_id: AppId): string {
  return `${auth_server_uri}/api/apis/${encodeURIComponent(api_server_id)}/connect_app/${encodeURIComponent(client_app_id)}/scopes`;
}

const scopePolicyResponseSchema = z
  .object({ success: z.literal(true), policy: appApiScopePolicySchema })
  .loose();

/**
 * `GET /api/apis/[api_server_id]/connect_app/[client_app_id]/scopes`: which
 * of the API server's scopes a connected app may be granted (on behalf of
 * users, and for its service account).
 */
export async function getAppApiScopePolicy({
  adapter,
  auth_server_uri,
  api_server_id,
  client_app_id,
}: IApiServerScopesRequestOpts & { client_app_id: AppId }): Promise<AppApiScopePolicy> {
  await apiServerIdSchema.parseAsync(api_server_id);
  await appIdSchema.parseAsync(client_app_id);
  const response = await adapter.fetch(scopePolicyUrl(auth_server_uri, api_server_id, client_app_id), {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) {
    return await readFailureMessage(response, "load the app's API scope allowances");
  }
  const parsed = scopePolicyResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("API scope allowances response was malformed", { cause: parsed.error });
  }
  return parsed.data.policy;
}

/**
 * `PUT /api/apis/[api_server_id]/connect_app/[client_app_id]/scopes`:
 * replaces a connected app's API scope allowances. Requires management
 * access to the API server.
 */
export async function updateAppApiScopePolicy({
  adapter,
  auth_server_uri,
  api_server_id,
  client_app_id,
  update,
}: IApiServerScopesRequestOpts & {
  client_app_id: AppId;
  update: UpdateAppApiScopePolicyRequest;
}): Promise<AppApiScopePolicy> {
  await apiServerIdSchema.parseAsync(api_server_id);
  await appIdSchema.parseAsync(client_app_id);
  const body = await updateAppApiScopePolicyRequestSchema.parseAsync(update);
  const response = await adapter.fetch(scopePolicyUrl(auth_server_uri, api_server_id, client_app_id), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  if (!response.ok) {
    return await readFailureMessage(response, "update the app's API scope allowances");
  }
  const parsed = scopePolicyResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("API scope allowances update response was malformed", { cause: parsed.error });
  }
  return parsed.data.policy;
}

function firstPartyUrl(auth_server_uri: string, api_server_id: ApiServerId, client_app_id: AppId): string {
  return `${auth_server_uri}/api/apis/${encodeURIComponent(api_server_id)}/connect_app/${encodeURIComponent(client_app_id)}/first-party`;
}

const firstPartyResponseSchema = z
  .object({ success: z.literal(true), first_party: z.boolean() })
  .loose();

/**
 * `GET /api/apis/[api_server_id]/connect_app/[client_app_id]/first-party`:
 * whether a connection is first-party (users signing in to the app for the
 * API server consent implicitly, without the consent screen). Requires
 * management access to the API server or the app.
 */
export async function getAppApiConnectionFirstParty({
  adapter,
  auth_server_uri,
  api_server_id,
  client_app_id,
}: IApiServerScopesRequestOpts & { client_app_id: AppId }): Promise<boolean> {
  await apiServerIdSchema.parseAsync(api_server_id);
  await appIdSchema.parseAsync(client_app_id);
  const response = await adapter.fetch(firstPartyUrl(auth_server_uri, api_server_id, client_app_id), {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) {
    return await readFailureMessage(response, "load whether the connection is first-party");
  }
  const parsed = firstPartyResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("First-party connection response was malformed", { cause: parsed.error });
  }
  return parsed.data.first_party;
}

/**
 * `PUT /api/apis/[api_server_id]/connect_app/[client_app_id]/first-party`:
 * marks a connection first-party, or not. Platform administrators only.
 */
export async function setAppApiConnectionFirstParty({
  adapter,
  auth_server_uri,
  api_server_id,
  client_app_id,
  first_party,
}: IApiServerScopesRequestOpts & {
  client_app_id: AppId;
  first_party: boolean;
}): Promise<boolean> {
  await apiServerIdSchema.parseAsync(api_server_id);
  await appIdSchema.parseAsync(client_app_id);
  const body = await updateAppApiConnectionFirstPartyRequestSchema.parseAsync({ first_party });
  const response = await adapter.fetch(firstPartyUrl(auth_server_uri, api_server_id, client_app_id), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  if (!response.ok) {
    return await readFailureMessage(response, "update whether the connection is first-party");
  }
  const parsed = firstPartyResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error("First-party connection update response was malformed", { cause: parsed.error });
  }
  return parsed.data.first_party;
}
