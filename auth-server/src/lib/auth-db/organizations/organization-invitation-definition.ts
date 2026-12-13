import { organizationIdSchema } from "@schemavaults/auth-common";
import { z } from "zod";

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
 * An ORGANIZATION_INVITATIONS row. An invitation is made out either to an
 * account or to an e-mail address (migration 00061):
 *
 * - by user id: `invitee_uid` is the account, `invitee_email` is null;
 * - by e-mail address: `invitee_email` is the address (trimmed and
 *   lowercased), and `invitee_uid` stays null until the account holding
 *   that address as its verified e-mail accepts or declines.
 *
 * `invitationInviteeKind()` tells the two apart.
 */
export const organizationInvitationDefinitionSchema = z
  .object({
    invitation_id: z.guid(),
    organization_id: organizationIdSchema,
    inviter_uid: z.guid(),
    invitee_uid: z.guid().nullable(),
    invitee_email: z.string().nullable(),
    status: organizationInvitationStatusSchema,
    created_at: z.number().positive(),
    expires_at: z.number().positive(),
    responded_at: z.number().positive().nullable().optional(),
  })
  .required({
    invitation_id: true,
    organization_id: true,
    inviter_uid: true,
    invitee_uid: true,
    invitee_email: true,
    status: true,
    created_at: true,
    expires_at: true,
  })
  .strict();

export type OrganizationInvitationDefinition = z.infer<
  typeof organizationInvitationDefinitionSchema
>;
