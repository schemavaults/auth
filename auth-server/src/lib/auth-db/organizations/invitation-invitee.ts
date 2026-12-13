import { normalizeEmail } from "@schemavaults/auth-common";
import type { OrganizationInvitationDefinition } from "./organization-invitation-definition";

/**
 * Who an invitation is made out to: an account (by user id) or an e-mail
 * address. The address is the one the inviter wrote, normalized.
 */
export type InvitationInvitee =
  | { readonly kind: "uid"; readonly uid: string }
  | { readonly kind: "email"; readonly email: string };

export type InvitationInviteeKind = InvitationInvitee["kind"];

/** The account answering an invitation, as its USERS row has it (not as a token claims it). */
export interface InvitationResponder {
  readonly uid: string;
  readonly email: string;
  readonly email_verified: boolean;
}

/** An invitee named by e-mail address, with the address normalized. */
export function inviteeByEmail(email: string): InvitationInvitee {
  return { kind: "email", email: normalizeEmail(email) };
}

/**
 * How an invitation names its invitee. Only invitations made out to an
 * address carry one; rows from before migration 00061 have none and count
 * as invitations by user id.
 */
export function invitationInviteeKind(
  invitation: Pick<OrganizationInvitationDefinition, "invitee_email">,
): InvitationInviteeKind {
  return invitation.invitee_email === null ? "uid" : "email";
}

/**
 * The address whose invitations an account may answer: its own, once
 * verified. Anyone can register an address they do not own, so an
 * unverified one claims nothing; the account does not even see invitations
 * made out to it.
 */
export function claimableInvitationAddress(
  user: Pick<InvitationResponder, "email" | "email_verified">,
): string | null {
  return user.email_verified ? normalizeEmail(user.email) : null;
}

/**
 * Whether `responder` is the invitee: the account an invitation is bound
 * to, or, for an invitation made out to an address that nobody answered
 * yet, the account holding that address as its verified e-mail.
 */
export function mayRespondToInvitation(
  invitation: Pick<OrganizationInvitationDefinition, "invitee_uid" | "invitee_email">,
  responder: InvitationResponder,
): boolean {
  if (invitation.invitee_uid !== null) {
    return invitation.invitee_uid === responder.uid;
  }
  return invitation.invitee_email !== null && invitation.invitee_email === claimableInvitationAddress(responder);
}
