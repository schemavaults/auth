import type { AnyOperationDefinition } from "@schemavaults/openapi-operations";
import { listMyAuditLog } from "@/app/api/me/audit-log/operation";
import {
  cancelMyAccountDeletion,
  getMyAccountDeletion,
  scheduleMyAccountDeletion,
} from "@/app/api/me/account-deletion/operation";
import { listMyInvitations } from "@/app/api/me/invitations/operation";
import { listMyOrganizationMfaRequirements } from "@/app/api/me/organization-mfa-requirements/operation";
import { listMyConnectedApps } from "@/app/api/me/connected-apps/operation";
import { revokeMyAppScopeConsent } from "@/app/api/me/connected-apps/[app_id]/scopes/[api_server_scope_id]/operation";
import { listMyOrganizations } from "@/app/api/me/organizations/operation";
import { getMyOrganizationRole } from "@/app/api/me/organizations/[organization_id]/role/operation";
import { listUserOrganizations } from "@/app/api/user/organizations/operation";
import { getUserProfile, updateUserProfile } from "@/app/api/user/profile/operation";

/** Operations of the "account" domain, in the order they appear in the docs. */
export const accountOperations: readonly AnyOperationDefinition[] = [
  getUserProfile,
  updateUserProfile,
  listMyOrganizations,
  getMyOrganizationRole,
  listUserOrganizations,
  listMyInvitations,
  listMyOrganizationMfaRequirements,
  listMyConnectedApps,
  revokeMyAppScopeConsent,
  listMyAuditLog,
  getMyAccountDeletion,
  scheduleMyAccountDeletion,
  cancelMyAccountDeletion,
];
