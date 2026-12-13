export type * from "./organizations-table";
export type * from "./organization-membership-roles-table";
export type * from "./organization-invitations-table";

export { OrganizationsRegistry, OrganizationsRegistry as default } from "./organizations-registry";
export type { DeleteOrganizationResult } from "./organizations-registry";
export type { IOrganizationsRegistry } from "./IOrganizationsRegistry";

export { MAXIMUM_USER_ORGANIZATIONS } from "@schemavaults/auth-common";

export {
  organizationMembershipRoleTypeSchema,
  organizationMembershipRoleTypes,
  isValidOrganizationMembershipRoleType
} from "@schemavaults/auth-common";
export type { OrganizationMembershipRoleType } from "@schemavaults/auth-common";

export type * from "./organization-membership-role-definition";
export type * from "./organization-member-with-user-data";

export * from "./organization-invitation-definition";
export { createOrganization } from './create-organization';
export {
  claimableInvitationAddress,
  invitationInviteeKind,
  inviteeByEmail,
  mayRespondToInvitation,
} from "./invitation-invitee";
export type { InvitationInvitee, InvitationInviteeKind, InvitationResponder } from "./invitation-invitee";
export {
  createOrganizationInvitation,
  PendingOrganizationInvitationExistsError,
} from "./create-organization-invitation";
export type { CreateOrganizationInvitationParams } from "./create-organization-invitation";
export { hasPendingOrganizationInvitation } from "./has-pending-organization-invitation";
export { hasOrganizationMembershipRow } from "./has-organization-membership-row";
export { loadInvitationResponder } from "./load-invitation-responder";
export { revokeSupersededOrganizationInvitations } from "./revoke-superseded-organization-invitations";
export { listOrganizationInvitations } from "./list-organization-invitations";
export type { OrganizationInvitationWithUserData, ListOrganizationInvitationsOptions } from "./list-organization-invitations";
export { listUserPendingInvitations } from "./list-user-pending-invitations";
export type { UserPendingInvitation } from "./list-user-pending-invitations";
export { lookupInvitation } from "./lookup-invitation";
export { respondToInvitation } from "./respond-to-invitation";
export type { InvitationResponseAction, RespondToInvitationResult } from "./respond-to-invitation";
export { revokeInvitation } from "./revoke-invitation";
export type { RevokeInvitationResult } from "./revoke-invitation";
export { addOrganizationMembership } from './add-organization-membership';
export {
  assignOrganizationMembership,
  AlreadyOrganizationMemberError,
  AssignedUserNotFoundError,
  OrganizationMembershipLimitReachedError,
} from './assign-organization-membership';
export type {
  AssignOrganizationMembershipParams,
  AssignOrganizationMembershipResult,
} from './assign-organization-membership';
export {
  updateOrganizationMemberRole,
  LastOrganizationOwnerError,
  OrganizationMembershipNotFoundError,
} from './update-organization-member-role';
export { countUserRealMemberships } from './count-user-real-memberships';
export { hasUserExceededMaximumOrgMemberships } from './has-user-exceeded-maximum-org-memberships';
export { listAllOrganizations } from './list-all-organizations';
export { listOrganizationsCreatedSince } from './list-organizations-created-since';
export {
  listUserOrganizationMemberships,
  getVirtualOrganizationMembershipSource,
  ADMIN_VIRTUAL_MEMBERSHIP_ID_PREFIX,
  SERVICE_ACCOUNT_VIRTUAL_MEMBERSHIP_ID_PREFIX,
} from './list-user-organization-memberships';
export type { VirtualOrganizationMembershipSource } from './list-user-organization-memberships';
export { listUserOrganizationMembershipDetails } from './list-user-organization-membership-details';
export type { ListUserOrganizationMembershipDetailsOptions } from './list-user-organization-membership-details';
export { listUserOrganizations } from './list-user-organizations';
