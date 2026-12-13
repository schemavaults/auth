import { z } from "zod";
import { type OrganizationID, organizationIdSchema } from "./organization_id";

export const organizationInvitationStatusTypes = [
  "pending",
  "accepted",
  "declined",
  "revoked",
  "expired",
] as const;

export type OrganizationInvitationStatus =
  (typeof organizationInvitationStatusTypes)[number];

export const organizationInvitationStatusSchema = z.enum(organizationInvitationStatusTypes);

/**
 * Organization invitation as returned by the API for display in the UI.
 * Includes display fields like organization_name and inviter_email.
 *
 * An invitation names its invitee by exactly one of `invitee_uid` (made
 * out to a user id) and `invitee_email` (made out to an e-mail address).
 * The other is never returned: the user id behind an address, or the
 * address behind a user id, is not the inviter's to learn.
 */
export interface OrganizationInvitation {
  invitation_id: string;
  organization_id: OrganizationID;
  organization_name?: string;
  inviter_uid: string;
  inviter_email?: string;
  /** Only on an invitation made out to a user id. */
  invitee_uid?: string;
  /** Only on an invitation made out to an e-mail address: that address. */
  invitee_email?: string;
  status: OrganizationInvitationStatus;
  created_at: number;
  expires_at: number;
  responded_at?: number | null;
}

/**
 * Pending invitation for a user, with display fields for the account page.
 */
export interface UserPendingInvitation {
  invitation_id: string;
  organization_id: OrganizationID;
  organization_name: string;
  inviter_uid: string;
  inviter_email: string;
  status: OrganizationInvitationStatus;
  created_at: number;
  expires_at: number;
}

/**
 * Invitation with user data, for displaying in the organization's sent invitations list.
 *
 * Like {@link OrganizationInvitation}, an entry carries `invitee_uid` or
 * `invitee_email`, whichever the invitation was made out to, never both
 * (auth servers older than address-bound invitations returned both).
 */
export interface OrganizationInvitationWithUserData {
  invitation_id: string;
  organization_id: OrganizationID;
  inviter_uid: string;
  inviter_email: string;
  /** Only on an invitation made out to a user id. */
  invitee_uid?: string;
  /** Only on an invitation made out to an e-mail address: that address. */
  invitee_email?: string;
  /**
   * Whether the invitee verified their e-mail address. An invitee whose
   * address is unverified cannot accept the invitation until they verify it.
   * Only on an invitation made out to a user id: whether an account holds
   * (and verified) an invited address is not disclosed.
   */
  invitee_email_verified?: boolean;
  status: OrganizationInvitationStatus;
  created_at: number;
  expires_at: number;
  responded_at?: number | null;
}

export const organizationInvitationSchema = z.object({
  invitation_id: z.guid(),
  organization_id: organizationIdSchema,
  organization_name: z.string().optional(),
  inviter_uid: z.guid(),
  inviter_email: z.email().optional(),
  invitee_uid: z.guid().optional(),
  invitee_email: z.email().optional(),
  status: organizationInvitationStatusSchema,
  created_at: z.number().positive(),
  expires_at: z.number().positive(),
  responded_at: z.number().positive().nullable().optional(),
});
