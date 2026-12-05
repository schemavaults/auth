import "server-only";

import {
  withAuthenticatedServerComponentRouteGuard,
  type IProtectedAuthenticatedServerComponentPageProps,
} from "@/lib/withAuthenticatedRouteGuard";
import type { ReactElement } from "react";
import JwksAccessKeysPageView from "./jwks-access-keys-page-view";
import {
  type ApiServerId,
  apiServerIdSchema,
  type SchemaVaultsApiServerDefinition,
} from "@schemavaults/app-definitions";
import getAuthServerAppId from "@/lib/config/auth-server-app-id";
import redirectWithError from "@/lib/redirect-with-error";
import reportServerException from "@/lib/reportServerException";
import { loadApiServerDefinitionFromDatabase } from "@/lib/auth-db/apis";
import { canUserManageResource } from "@/lib/ownership/resource-access";
import { isHardcodedApiServerId } from "@schemavaults/app-definitions";
import { JwksAccessKeysRegistry, type JwksAccessKeyStatusQueryResponse } from "@/lib/auth-db/jwks-access-keys";
import { connection } from "next/server";
import type { ServerRuntime } from "next/types";
import { pageTitleMetadata } from "@/lib/page-metadata";

export const generateMetadata = pageTitleMetadata("/apis/[api_server_id]/jwks-access-keys");

export default async function JwksAccessKeysPage(
  pageParams: PageProps<"/apis/[api_server_id]/jwks-access-keys">
): Promise<ReactElement> {
  await connection();
  const { api_server_id: raw_api_server_id } = await pageParams.params;
  // Only forward a next_href when the api_server_id is well-formed; a
  // malformed id would 400 after login anyway, so the login redirect
  // carries no destination in that case.
  const parsed_api_server_id = apiServerIdSchema.safeParse(raw_api_server_id);
  return await withAuthenticatedServerComponentRouteGuard(
    async function JwksAccessKeysPageServerComponent({
      dbh,
      user,
    }: IProtectedAuthenticatedServerComponentPageProps): Promise<ReactElement> {
      let api_server_id: ApiServerId;
      try {
        const parsed_api_server_id = await apiServerIdSchema.safeParseAsync((await pageParams.params).api_server_id)
        if (!parsed_api_server_id.success) {
          throw parsed_api_server_id.error;
        }
        api_server_id = parsed_api_server_id.data;
      } catch (e: unknown) {
        console.error("[JwksAccessKeysPage] There was an attempt to load a page with an invalid 'api_server_id': ", e);
        redirectWithError(400, "bad_request");
      }

      // Block access to JWKS access keys page for the auth server's own API - it is the JWKS provider
      if (api_server_id === getAuthServerAppId()) {
        console.warn("[JwksAccessKeysPage] Blocking access - the auth server is the JWKS provider");
        redirectWithError(403, 'forbidden');
      }

      const hardcoded: boolean = isHardcodedApiServerId(api_server_id)
      if (hardcoded && !user.admin) {
        console.warn("[JwksAccessKeysPage] Blocking access - hardcoded API servers can only be viewed by admins")
        redirectWithError(403, 'forbidden');
      }


      const api_server: SchemaVaultsApiServerDefinition = await loadApiServerDefinitionFromDatabase({ api_server_id, db: dbh.db });
      // Organization owners/admins, the owning user of a user-owned API
      // server, and global admins may manage access keys. Platform-owned
      // API servers are admin-only.
      const canView: boolean = await canUserManageResource(dbh.db, user, api_server);
      if (!canView) {
        console.warn("[JwksAccessKeysPage] Blocking access - user does not own this API server!")
        redirectWithError(403, 'forbidden');
      }

      const jwks_access_key_registry = new JwksAccessKeysRegistry(dbh.db);

      let key_metadata: JwksAccessKeyStatusQueryResponse | null
      try {
        key_metadata = await jwks_access_key_registry.getKeyMetadata(api_server_id);
      } catch (e: unknown) {
        console.error(`Error loading key metadata for API server with ID '${api_server_id}': `, e);
        await reportServerException(e, {
          op_name: "JwksAccessKeysPage.getKeyMetadata",
          route: "/apis/[api_server_id]/jwks-access-keys",
          uid: user.uid,
          context: { api_server_id },
        });
        redirectWithError(500, 'internal_server_error');
      }

      return (
        <JwksAccessKeysPageView
          api_server_id={api_server_id}
          preloaded_latest_jwks_access_keys_metadata={{
            success: true,
            key_metadata: key_metadata ?? false
          }}
        />
      );
    },
    parsed_api_server_id.success
      ? { next_href: `/apis/${parsed_api_server_id.data}/jwks-access-keys` }
      : undefined,
  );
}

export const runtime: ServerRuntime = "nodejs";
