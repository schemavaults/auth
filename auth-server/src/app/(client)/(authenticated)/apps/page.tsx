import "server-only";
import type { ReactElement } from "react";

import AppsPageView from "./apps_page_view";
import {
  type IProtectedAuthenticatedServerComponentPageProps,
  withAuthenticatedServerComponentRouteGuard,
} from "@/lib/withAuthenticatedRouteGuard";
import { preloadAppsTable, SchemaVaultsAppRegistry } from "@/lib/auth-db/apps";
import { listUserOrganizationMemberships } from "@/lib/auth-db/organizations/list-user-organization-memberships";
import allowUserOwnedResourceCreation from "@/lib/config/allow-user-owned-resource-creation";
import { isDynamicClientRegistrationEnabled } from "@/lib/oidc/dynamic-client-registration/settings";
import { withServerTrace } from "@/lib/withServerTrace";
import reportServerException from "@/lib/reportServerException";
import { connection } from "next/server";
import type { ServerRuntime } from "next";
import { pageTitleMetadata } from "@/lib/page-metadata";

export const generateMetadata = pageTitleMetadata("/apps");

/**
 * `/apps`: every client application the current user can reach by
 * ownership — their own account's, their organizations', and (for admins)
 * the platform's — with an owner-type filter. The non-admin counterpart of
 * `/admin/apps`.
 */
async function AppsPageServerComponent({
  user,
  dbh,
  redis,
}: IProtectedAuthenticatedServerComponentPageProps): Promise<ReactElement> {
  const [
    appsResult,
    membershipsResult,
    userOwnedCreationResult,
    dynamicClientRegistrationResult,
  ] = await withServerTrace({
    op_name: "GET /apps (preload data)",
    op_category: "subroutine",
    event_id: crypto.randomUUID(),
    callback: async () =>
      await Promise.allSettled([
        preloadAppsTable({
          appsRegistry: new SchemaVaultsAppRegistry(dbh.db),
          list_apps_query_type: "accessible",
          user,
        }),
        listUserOrganizationMemberships(dbh.db, user.uid, user.admin ?? false),
        allowUserOwnedResourceCreation(dbh.db, redis.client),
        // Only admins can see dynamically registered clients, so the
        // setting is irrelevant to everyone else.
        user.admin === true
          ? isDynamicClientRegistrationEnabled(dbh.db, redis.client)
          : Promise.resolve(false),
      ]),
  });

  // On preload failure the card fetches client-side from
  // GET /api/apps?list_apps_query_type=accessible instead.
  const preloaded_apps =
    appsResult.status === "fulfilled" ? appsResult.value : undefined;
  if (appsResult.status === "rejected") {
    console.error("Failed to preload accessible apps for /apps:", appsResult.reason);
    await reportServerException(appsResult.reason, {
      op_name: "AppsPage.preloadAppsTable",
      route: "/apps",
      uid: user.uid,
      context: { nonFatal: true },
    });
  }

  // Organizations the user administers, so organization-owned rows can
  // expose management actions without a round trip per row.
  const managed_organization_ids: readonly string[] =
    membershipsResult.status === "fulfilled"
      ? membershipsResult.value
          .filter((m) => m.role === "owner" || m.role === "admin")
          .map((m) => m.organization_id)
      : [];
  if (membershipsResult.status === "rejected") {
    console.error(
      "Failed to preload organization memberships for /apps:",
      membershipsResult.reason,
    );
    await reportServerException(membershipsResult.reason, {
      op_name: "AppsPage.listUserOrganizationMemberships",
      route: "/apps",
      uid: user.uid,
      context: { nonFatal: true },
    });
  }

  if (userOwnedCreationResult.status === "rejected") {
    console.error(
      "Failed to load server setting for allow_user_owned_resource_creation on /apps:",
      userOwnedCreationResult.reason,
    );
    await reportServerException(userOwnedCreationResult.reason, {
      op_name: "AppsPage.allowUserOwnedResourceCreation",
      route: "/apps",
      uid: user.uid,
      context: { nonFatal: true },
    });
  }
  // Admins can always create their own apps; for everyone else the create
  // dialog offers the "Personal" owner iff the server setting allows it
  // (POST /api/apps enforces the setting regardless).
  const can_create_personal_apps: boolean =
    user.admin === true ||
    (userOwnedCreationResult.status === "fulfilled"
      ? userOwnedCreationResult.value
      : true);

  if (dynamicClientRegistrationResult.status === "rejected") {
    console.error(
      "Failed to load server setting for allow_dynamic_client_registration on /apps:",
      dynamicClientRegistrationResult.reason,
    );
    await reportServerException(dynamicClientRegistrationResult.reason, {
      op_name: "AppsPage.isDynamicClientRegistrationEnabled",
      route: "/apps",
      uid: user.uid,
      context: { nonFatal: true },
    });
  }
  // The setting defaults to off; on failure the "Dynamic registration"
  // filter is still offered whenever such apps are listed.
  const dynamic_client_registration_enabled: boolean =
    dynamicClientRegistrationResult.status === "fulfilled"
      ? dynamicClientRegistrationResult.value
      : false;

  return (
    <AppsPageView
      preloaded_apps={preloaded_apps}
      managed_organization_ids={managed_organization_ids}
      can_create_personal_apps={can_create_personal_apps}
      dynamic_client_registration_enabled={dynamic_client_registration_enabled}
      is_admin={user.admin === true}
    />
  );
}

export default async function AppsPage(): Promise<ReactElement> {
  await connection();
  return await withAuthenticatedServerComponentRouteGuard(
    AppsPageServerComponent,
    { next_href: "/apps" },
  );
}

export const runtime: ServerRuntime = "nodejs";
