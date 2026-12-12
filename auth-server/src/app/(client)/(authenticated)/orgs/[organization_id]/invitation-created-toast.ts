import type { InviteMemberInputMode } from "@schemavaults/auth-common";

/** `data.invitee` of POST /api/organizations/{organization_id}/invitations. */
export interface CreatedInvitationInvitee {
  uid?: string;
  email?: string;
  email_verified?: boolean;
}

/**
 * What the owner is told once an invitation was created.
 *
 * By e-mail address the server answers the same way whether or not an
 * account uses the address, so the toast says what happens in either case
 * rather than "sent". By user id it never returns the account's address:
 * the toast names nobody, and warns when the invitee still has to verify
 * their address before they can accept.
 */
export function invitationCreatedToast(
  input_mode: InviteMemberInputMode,
  invitee: CreatedInvitationInvitee | undefined,
): { title: string; description: string } {
  if (input_mode === "email") {
    const address: string = invitee?.email ?? "that address";
    return {
      title: "Invitation created",
      description: `If ${address} is the verified email address of an account, we emailed them the invitation. If not, it waits for them to register and verify that address. You can revoke it under Sent Invitations.`,
    };
  }
  if (invitee?.email_verified === false) {
    return {
      title: "Invitation sent",
      description:
        "This user has not verified their email address yet, so they cannot accept the invitation until they do. If you did not expect that, make sure the account is theirs.",
    };
  }
  return { title: "Invitation sent", description: "An invitation has been sent to this user." };
}

export default invitationCreatedToast;
