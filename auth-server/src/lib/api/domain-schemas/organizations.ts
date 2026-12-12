import {
  organizationIdSchema,
  organizationInvitationSchema,
  organizationMembershipRoleTypeSchema,
} from "@schemavaults/auth-common";
import { z, withOpenApi } from "@schemavaults/openapi-operations";

/**
 * Schemas shared by the "organizations" and "account" operations. Types
 * that only existed in TypeScript on the old route handlers
 * (`OrganizationInvitationWithUserData`, `OrganizationMemberWithUserData`)
 * get a zod equivalent here so the OpenAPI document can describe them.
 */

/** `{organization_id}` path parameter of every organization-scoped operation. */
export const organizationIdParams = z.object({
  organization_id: withOpenApi(organizationIdSchema, {
    description: "Organization id (URL-safe slug)",
    example: "acme-inc",
  }),
});

/** A membership role: `owner`, `member`, or the virtual `admin` role of platform administrators. */
export const OrganizationMembershipRole = withOpenApi(organizationMembershipRoleTypeSchema, {
  description:
    "Membership role in the organization: `owner`, `member`, or `admin` (the virtual role platform administrators hold in the owner organization).",
  example: "member",
});

const INVITEE_UID_DESCRIPTION =
  "The invited account. Only on an invitation made out to a user id; an invitation made out to an e-mail address never says which account, if any, holds the address.";
const INVITEE_EMAIL_DESCRIPTION =
  "The address the invitation was made out to, as the inviter wrote it (lowercased). Only on an invitation made out to an e-mail address; the address of an account invited by user id is never returned.";

/**
 * An organization invitation as the API returns it (built by
 * `toOrganizationInvitationResource()`): it names its invitee by
 * `invitee_uid` or by `invitee_email`, whichever it was made out to.
 */
export const OrganizationInvitation = withOpenApi(
  organizationInvitationSchema.extend({
    invitee_uid: z.guid().optional().openapi({ description: INVITEE_UID_DESCRIPTION }),
    invitee_email: z.email().optional().openapi({ description: INVITEE_EMAIL_DESCRIPTION }),
  }),
  "OrganizationInvitation",
  {
    description:
      "An invitation to join an organization, made out either to a user id (`invitee_uid`) or to an e-mail address (`invitee_email`). Exactly one of the two is present.",
  },
);

/** An invitation as listed for organization owners (built by `toOrganizationInvitationListEntry()`). */
export const OrganizationInvitationListEntry = organizationInvitationSchema
  .extend({
    invitee_uid: z.guid().optional().openapi({ description: INVITEE_UID_DESCRIPTION }),
    invitee_email: z.email().optional().openapi({ description: INVITEE_EMAIL_DESCRIPTION }),
    invitee_email_verified: z.boolean().optional().openapi({
      description:
        "Whether the invited account verified its e-mail address: an invitee whose address is unverified cannot accept until they verify it. Only on an invitation made out to a user id; whether an account holds an invited address is not disclosed.",
    }),
    inviter_email: z.email().openapi({ description: "E-mail address of the inviting user" }),
  })
  .openapi("OrganizationInvitationListEntry");

/** A member of an organization joined with the user's account data (`OrganizationMemberWithUserData`). */
export const OrganizationMember = z
  .object({
    membership_declaration_id: z.string().openapi({ description: "Id of the membership row" }),
    organization_id: organizationIdSchema,
    uid: z.guid().openapi({ description: "The member's user id" }),
    role: OrganizationMembershipRole,
    membership_created_at: z.number().openapi({ description: "Unix epoch milliseconds the membership was created" }),
    email: z.email(),
    email_verified: z.boolean().optional(),
    admin: z.boolean().optional().openapi({ description: "Whether the member is a platform administrator" }),
    disabled: z.boolean().optional().openapi({ description: "Whether the member's account is disabled" }),
  })
  .openapi("OrganizationMember");
