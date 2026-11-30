import { z } from "zod";

/**
 * The roles the service account of an organization-owned client application
 * may hold in the organization that owns the app (its virtual membership,
 * `PUT /api/apps/{app_id}/service-account/organization-membership`): only
 * `member`.
 *
 * Organization roles govern people. A service account is a machine
 * credential: whoever holds the app's client secret acts as it, it cannot
 * meet an organization's MFA requirement, and it is not listed among the
 * organization's members. So it joins as a member only, and gets any further
 * permission at a resource server from API scopes (the app's service-account
 * scope allowance), which that API server's owner grants.
 */
export const serviceAccountOrganizationMembershipRoles = ["member"] as const;

export type ServiceAccountOrganizationMembershipRole =
  (typeof serviceAccountOrganizationMembershipRoles)[number];

export const serviceAccountOrganizationMembershipRoleSchema = z.enum(
  serviceAccountOrganizationMembershipRoles,
);

export function isServiceAccountOrganizationMembershipRole(
  role: unknown,
): role is ServiceAccountOrganizationMembershipRole {
  return (
    typeof role === "string" &&
    (serviceAccountOrganizationMembershipRoles as readonly string[]).includes(
      role,
    )
  );
}
