import "server-only";

import OrgPageView from "./org_page_view";
import type { ReactElement } from "react";
import {
  type IProtectedAuthenticatedServerComponentPageProps,
  withAuthenticatedServerComponentRouteGuard,
} from "@/lib/withAuthenticatedRouteGuard";
import {
  OrganizationsRegistry,
  type OrganizationMemberWithUserData,
} from "@/lib/auth-db/organizations";
import type { ServerRuntime } from "next";
import {
  type OrganizationDefinition,
  type OrganizationID,
  type OrganizationMembershipRoleType,
  organizationIdSchema,
} from "@schemavaults/auth-common/organizations";
import { redirect } from "next/navigation";
import type { OrganizationMemberTableData } from "@schemavaults/auth-ui";
import {
  SchemaVaultsAppRegistry,
  AuthorizedAppsRegistry,
  preloadAppsTable,
} from "@/lib/auth-db/apps";
import {
  SchemaVaultsApiServerRegistry,
  preloadApiServersTable,
} from "@/lib/auth-db/apis";
import redirectWithError from "@/lib/redirect-with-error";
import reportServerException from "@/lib/reportServerException";
import allowUserOwnedResourceCreation from "@/lib/config/allow-user-owned-resource-creation";
import { connection } from "next/server";
import { getHardcodedOrgs } from "@schemavaults/auth-common";
import loadOrganizationMfaRequirementView from "@/lib/organization-mfa-requirements/load-organization-mfa-requirement";
import type { OrganizationMfaRequirementView } from "@/lib/organization-mfa-requirements/types";
import { pageTitleMetadata } from "@/lib/page-metadata";

export const generateMetadata = pageTitleMetadata("/orgs/[organization_id]");

function memberToTableData(
  member: OrganizationMemberWithUserData,
): OrganizationMemberTableData {
  return {
    membership_declaration_id: member.membership_declaration_id,
    organization_id: member.organization_id,
    uid: member.uid,
    role: member.role,
    membership_created_at: member.membership_created_at,
    email: member.email,
    email_verified: member.email_verified,
    admin: member.admin,
    disabled: member.disabled,
  };
}

async function PreloadedOrgPage(
  { user, dbh, redis }: IProtectedAuthenticatedServerComponentPageProps,
  pageParams: PageProps<"/orgs/[organization_id]">,
): Promise<ReactElement> {
  const { organization_id: org_id_param } = await pageParams.params;

  const parsed_org_id = await organizationIdSchema.safeParseAsync(org_id_param);
  if (!parsed_org_id.success) {
    redirectWithError(400, 'bad_request')
  }
  const organization_id: OrganizationID = parsed_org_id.data;

  const registry = new OrganizationsRegistry(dbh.db);

  // Check access: user must be admin OR member of the organization
  // Also determine if user is an owner of this organization
  let isOrgOwner = false;
  let userRole: OrganizationMembershipRoleType | undefined = undefined;
  // Whether the viewer holds a membership row (platform admins may not)
  let viewerIsMember = false;
  if (user.admin) {
    isOrgOwner = true;
    const userMemberships = await registry.listUserOrganizationMemberships(user.uid, false);
    const userMembership = userMemberships.find(m => m.organization_id === organization_id);
    userRole = userMembership?.role ?? "admin";
    viewerIsMember = userMembership !== undefined;
  } else {
    const userMemberships = await registry.listUserOrganizationMemberships(user.uid, false);
    const userMembership = userMemberships.find(m => m.organization_id === organization_id);
    if (!userMembership) {
      redirectWithError(403, 'forbidden')
    }
    userRole = userMembership.role;
    isOrgOwner = userMembership.role === "owner" || userMembership.role === 'admin';
    viewerIsMember = true;
  }

  // System organizations cannot require MFA (their membership follows the
  // platform admin flag), so they get no requirement card.
  const isSystemOrganization: boolean = getHardcodedOrgs().some(
    (org) => org.organization_id === organization_id,
  );

  let organization: OrganizationDefinition;
  try {
    organization = await registry.lookupOrganization(organization_id);
  } catch (e: unknown) {
    console.error(`Failed to lookup organization '${organization_id}': `, e);
    redirect("/orgs?error=organization_not_found");
  }

  // Create registries for apps and API servers
  const appsRegistry = new SchemaVaultsAppRegistry(dbh.db);
  const authorizedAppsRegistry = new AuthorizedAppsRegistry(dbh.db);
  const apiServerRegistry = new SchemaVaultsApiServerRegistry(dbh.db);

  // Fetch members, apps, API servers and the personal-ownership setting in
  // parallel
  const [
    members,
    preloaded_apps,
    preloaded_api_servers,
    can_create_personal_resources,
    preloaded_mfa_requirement,
  ] = await Promise.all([
    registry.listOrganizationMembers(organization_id),
    preloadAppsTable({
      list_apps_query_type: "org",
      user,
      appsRegistry,
      authorizedAppsRegistry,
      organization_id,
    }),
    preloadApiServersTable({
      list_api_servers_query_type: "org",
      user,
      apiServerRegistry,
      organization_id,
    }),
    // Whether the create dialogs offer the "Personal" owner as well as this
    // organization. Admins are exempt from the setting; on failure the
    // option stays offered (POST /api/apps and /api/apis enforce it).
    user.admin === true
      ? Promise.resolve(true)
      : allowUserOwnedResourceCreation(dbh.db, redis.client).catch(
          async (e: unknown): Promise<boolean> => {
            console.error(
              "Failed to load server setting for allow_user_owned_resource_creation on /orgs/[organization_id]:",
              e,
            );
            await reportServerException(e, {
              op_name: "ViewOrganizationPage.allowUserOwnedResourceCreation",
              route: "/orgs/[organization_id]",
              uid: user.uid,
              context: { organization_id, nonFatal: true },
            });
            return true;
          },
        ),
    isSystemOrganization
      ? Promise.resolve(null)
      : loadOrganizationMfaRequirementView(dbh.db, {
          organization_id,
          caller_uid: user.uid,
          include_members: isOrgOwner,
        }).catch(async (e: unknown): Promise<OrganizationMfaRequirementView | null> => {
          await reportServerException(e, {
            op_name: "ViewOrganizationPage.loadOrganizationMfaRequirementView",
            route: "/orgs/[organization_id]",
            uid: user.uid,
            context: { organization_id, nonFatal: true },
          });
          return null;
        }),
  ]);

  const preloaded_members: readonly OrganizationMemberTableData[] =
    members.map(memberToTableData);

  return (
    <OrgPageView
      organization={organization}
      preloaded_members={preloaded_members}
      preloaded_apps={preloaded_apps}
      preloaded_api_servers={preloaded_api_servers}
      isOrgOwner={isOrgOwner}
      userRole={userRole}
      can_create_personal_resources={can_create_personal_resources}
      preloaded_mfa_requirement={preloaded_mfa_requirement}
      viewerIsMember={viewerIsMember}
      canViewAuditLog={user.admin === true || userRole === "owner"}
      platform_admin={
        user.admin === true
          ? { uid: user.uid, email: user.email }
          : undefined
      }
    />
  );
}

export default async function ViewOrganizationPage(
  pageParams: PageProps<"/orgs/[organization_id]">,
): Promise<ReactElement> {
  await connection();
  const { organization_id } = await pageParams.params;
  // Only forward a next_href when the organization_id is well-formed; a
  // malformed id would 400 after login anyway, so the login redirect
  // carries no destination in that case.
  const parsed_organization_id = organizationIdSchema.safeParse(organization_id);
  return await withAuthenticatedServerComponentRouteGuard(
    (props) => PreloadedOrgPage(props, pageParams),
    parsed_organization_id.success
      ? { next_href: `/orgs/${parsed_organization_id.data}` }
      : undefined,
  );
}

export const runtime: ServerRuntime = "nodejs";
