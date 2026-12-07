import { inviteMemberInputModes } from "@schemavaults/auth-common";
import { z, requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { OrganizationInvitation, organizationIdParams } from "@/lib/api/domain-schemas/organizations";
import { ErrorResponse, sessionErrorResponses, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import {
  OrganizationsRegistry,
  createOrganizationInvitation,
  listOrganizationInvitations,
} from "@/lib/auth-db/organizations";
import { getUserByEmail, getUserByUID, type UserDocument } from "@/lib/auth-db/users";
import captureServerException from "@/lib/captureServerException";
import recordAuditEvent from "@/lib/audit-log/record-audit-event";
import { sendTeamInvitationEmail } from "@/lib/mail/send-team-invitation-emails";
import { INVITATIONS_ROUTE, isOrganizationOwnerOrPlatformAdmin } from "./shared";

// Schema for invitation request body (organization_id comes from URL)
const CreateOrganizationInvitationRequest = z
  .object({
    input_mode: z.enum(inviteMemberInputModes).openapi({
      description: "How `identifier` names the invitee: by e-mail address or by user id",
      example: "email",
    }),
    identifier: z.string().min(1).openapi({
      description: "The invitee's e-mail address (`input_mode: email`) or user id (`input_mode: uid`)",
      example: "teammate@example.com",
    }),
  })
  .refine(
    (data) => {
      if (data.input_mode === "uid") {
        return z.guid().safeParse(data.identifier).success;
      } else if (data.input_mode === "email") {
        return z.email().safeParse(data.identifier).success;
      }
      return false;
    },
    { message: "Invalid identifier format for the selected input mode", path: ["identifier"] },
  )
  .openapi("CreateOrganizationInvitationRequest");

const InvitedUser = z
  .object({
    uid: z.guid().openapi({ description: "The invitee's user id" }),
    email: z.email().openapi({ description: "The invitee's e-mail address" }),
    email_verified: z.boolean().openapi({
      description:
        "Whether the invitee verified their e-mail address. Always true when invited by e-mail; an invitee invited by user id with an unverified address cannot accept until they verify it.",
    }),
  })
  .openapi("InvitedUser");

export const createOrganizationInvitationOperation = defineOperation({
  method: "post",
  path: INVITATIONS_ROUTE,
  summary: "Invite a user to an organization",
  description:
    "Creates a pending invitation for an existing user (looked up by e-mail address or user id) and e-mails them. Organization owners and platform administrators only. Refused when the user is already a member or already has a pending invitation, and, when looked up by e-mail address, while the account has not verified that address (`error: email_not_verified`): anyone can register an address they do not own, so an unverified address does not say whose account it is. An invitee invited by user id whose address is unverified cannot accept until they verify it (`invitee.email_verified` in the response).",
  tags: [API_TAGS.organizations],
  auth: requireAuth({
    schemes: sessionSchemes,
    notes: "Only organization owners or platform administrators may invite members.",
  }),
  request: {
    params: organizationIdParams,
    body: { lenientContentType: true, schema: CreateOrganizationInvitationRequest },
  },
  responses: {
    201: {
      description: "The invitation was created",
      schema: z.object({
        success: z.literal(true),
        message: z.string(),
        data: z.object({ invitation: OrganizationInvitation, invitee: InvitedUser }),
      }),
    },
    ...validationErrorResponse,
    ...sessionErrorResponses,
    404: { description: "No user matches the identifier", schema: ErrorResponse },
    409: {
      description:
        "The user is already a member, already has a pending invitation, or was looked up by an e-mail address they have not verified (`error: email_not_verified`)",
      schema: ErrorResponse,
    },
    500: { description: "Failed to create the invitation", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db, redis } = ctx.context;
    const { organization_id } = ctx.params;
    const { input_mode, identifier } = ctx.body;

    // Check access: user must be admin OR owner of the organization
    if (!(await isOrganizationOwnerOrPlatformAdmin(db, user, organization_id))) {
      return ctx.json(403, { success: false, message: "Only organization owners can invite members" });
    }

    // Look up the invitee
    let invitee: UserDocument | null;
    try {
      invitee = input_mode === "email" ? await getUserByEmail(db, identifier) : await getUserByUID(db, identifier);
    } catch (e: unknown) {
      await captureServerException(db, e, {
        op_name: "POST_create_invitation_handler.lookupInvitee",
        route: INVITATIONS_ROUTE,
        uid: user.uid,
        context: { organization_id, input_mode },
      });
      return ctx.json(500, { success: false, message: "Failed to lookup user" });
    }
    if (!invitee) {
      return ctx.json(404, {
        success: false,
        message: input_mode === "email" ? "No user found with that email address" : "No user found with that ID",
      });
    }
    const invitee_uid: string = invitee.uid;
    const invitee_email_verified: boolean = invitee.email_verified === true;

    // Check if user is already a member
    const registry = new OrganizationsRegistry(db);
    const inviteeMemberships = await registry.listUserOrganizationMembershipIds(invitee_uid, false);
    if (inviteeMemberships.includes(organization_id)) {
      return ctx.json(409, { success: false, message: "User is already a member of this organization" });
    }

    // Check if there's already a pending invitation
    const existingInvitations = await listOrganizationInvitations(db, organization_id, { status: "pending" });
    const existingInvitation = existingInvitations.find((inv) => inv.invitee_uid === invitee_uid);
    if (existingInvitation) {
      return ctx.json(409, { success: false, message: "There is already a pending invitation for this user" });
    }

    // Anyone can register an address they do not own and never verify it,
    // so an unverified address does not say whose account it is: inviting
    // "alice@example.com" must not reach a squatter's account. Accepting
    // requires a verified address too (PATCH .../{invitation_id}), which
    // also covers invitations by user id.
    if (input_mode === "email" && !invitee_email_verified) {
      return ctx.json(409, {
        success: false,
        error: "email_not_verified",
        message: `The account registered as ${invitee.email} has not verified that e-mail address, so it may not belong to the person who owns it. Ask them to verify their address (with the link e-mailed to them when they registered, or a new one from the banner shown when they sign in), then invite them again.`,
      });
    }

    // Create the invitation
    try {
      const invitation = await createOrganizationInvitation(db, {
        organization_id,
        inviter_uid: user.uid,
        invitee_uid,
      });

      try {
        await sendTeamInvitationEmail({ db, redis, organization_id, inviter_uid: user.uid, invitee_uid });
      } catch (emailError: unknown) {
        await captureServerException(db, emailError, {
          op_name: "POST_create_invitation_handler.sendTeamInvitationEmail",
          route: INVITATIONS_ROUTE,
          uid: user.uid,
          context: { organization_id, invitee_uid, nonFatal: true },
        });
      }

      await recordAuditEvent(db, {
        event_type: "organization.invitation_sent",
        actor: user,
        subject: { uid: invitee_uid },
        organization_id,
        request: ctx.request,
        details: { invitation_id: invitation.invitation_id },
      });

      return ctx.json(201, {
        success: true,
        message: invitee_email_verified
          ? "Invitation created successfully"
          : `Invitation created. ${invitee.email} has not verified their e-mail address yet and cannot accept until they do.`,
        data: {
          invitation,
          invitee: { uid: invitee_uid, email: invitee.email, email_verified: invitee_email_verified },
        },
      });
    } catch (e: unknown) {
      await captureServerException(db, e, {
        op_name: "POST_create_invitation_handler.createOrganizationInvitation",
        route: INVITATIONS_ROUTE,
        uid: user.uid,
        context: { organization_id, invitee_uid },
      });
      return ctx.json(500, { success: false, message: "Failed to create invitation" });
    }
  },
});
