import type { OrganizationID, OrganizationInvitationStatus } from "@schemavaults/auth-common";
import {
  invitationInviteeKind,
  type OrganizationInvitationDefinition,
  type OrganizationInvitationWithUserData,
} from "@/lib/auth-db/organizations";

/**
 * What the invitation endpoints return about an invitation's invitee.
 *
 * An invitation made out to a user id says which account: its
 * `invitee_uid`, never that account's e-mail address (a user id would
 * otherwise resolve to an address for anyone who creates an organization).
 * An invitation made out to an e-mail address says the address the inviter
 * wrote: never a user id, and nothing about an account, because whether
 * one holds the address is not the inviter's to learn. That stays true
 * once it was answered.
 */
export interface OrganizationInvitationResource {
  invitation_id: string;
  organization_id: OrganizationID;
  inviter_uid: string;
  invitee_uid?: string;
  invitee_email?: string;
  status: OrganizationInvitationStatus;
  created_at: number;
  expires_at: number;
  responded_at: number | null;
}

export interface OrganizationInvitationListEntryResource extends OrganizationInvitationResource {
  inviter_email: string;
  invitee_email_verified?: boolean;
}

/** The API form of an invitation. */
export function toOrganizationInvitationResource(
  invitation: OrganizationInvitationDefinition,
): OrganizationInvitationResource {
  const invitee: Pick<OrganizationInvitationResource, "invitee_uid" | "invitee_email"> =
    invitationInviteeKind(invitation) === "email"
      ? { invitee_email: invitation.invitee_email ?? undefined }
      : { invitee_uid: invitation.invitee_uid ?? undefined };
  return {
    invitation_id: invitation.invitation_id,
    organization_id: invitation.organization_id,
    inviter_uid: invitation.inviter_uid,
    ...invitee,
    status: invitation.status,
    created_at: invitation.created_at,
    expires_at: invitation.expires_at,
    responded_at: invitation.responded_at ?? null,
  };
}

/**
 * The API form of an invitation in the organization's list. Only an
 * invitation by user id says whether its invitee verified their address
 * (they cannot accept until they do).
 */
export function toOrganizationInvitationListEntry(
  row: OrganizationInvitationWithUserData,
): OrganizationInvitationListEntryResource {
  return {
    ...toOrganizationInvitationResource(row),
    inviter_email: row.inviter_email,
    ...(invitationInviteeKind(row) === "uid"
      ? { invitee_email_verified: row.invitee_account_email_verified === true }
      : {}),
  };
}
