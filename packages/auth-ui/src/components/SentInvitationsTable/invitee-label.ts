import type { OrganizationInvitationWithUserData } from "@schemavaults/auth-common";

type InvitationInvitee = Pick<OrganizationInvitationWithUserData, "invitee_email" | "invitee_uid">;

/**
 * What the invitation was made out to: an e-mail address or a user id.
 * The server returns one of the two, never both (the address of a user
 * invited by id is not the inviter's to see, nor the account behind an
 * invited address).
 */
export function inviteeLabel(invitation: InvitationInvitee): string {
  if (invitation.invitee_email) return invitation.invitee_email;
  return invitation.invitee_uid ? `user ${invitation.invitee_uid}` : "the invitee";
}

/** The text the table's search matches an invitation's invitee on: the address or the user id. */
export function inviteeSearchText(invitation: InvitationInvitee): string {
  return invitation.invitee_email ?? invitation.invitee_uid ?? "";
}
