import { z, requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { OrganizationInvitation } from "@/lib/api/domain-schemas/organizations";
import { toOrganizationInvitationResource } from "@/lib/api/domain-schemas/organization-invitation-resource";
import { ErrorResponse, sessionErrorResponses, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import {
  MAXIMUM_USER_ORGANIZATIONS,
  hasUserExceededMaximumOrgMemberships,
  invitationInviteeKind,
  loadInvitationResponder,
  lookupInvitation,
  mayRespondToInvitation,
  respondToInvitation,
  type InvitationResponder,
  type RespondToInvitationResult,
} from "@/lib/auth-db/organizations";
import { wouldJoiningViolateOrganizationMfaRequirement } from "@/lib/auth-db/organization-mfa-requirements";
import captureServerException from "@/lib/captureServerException";
import recordAuditEvent from "@/lib/audit-log/record-audit-event";
import { sendTeamInvitationAcceptedEmail } from "@/lib/mail/send-team-invitation-emails";
import { INVITATION_ROUTE, invitationParams } from "./shared";

class ExceededMembershipLimitError extends Error {}
class OrganizationRequiresMfaError extends Error {}
class EmailVerificationRequiredError extends Error {}
class NotTheInviteeError extends Error {}

const NOT_THE_INVITEE = {
  success: false,
  message: "You are not authorized to respond to this invitation",
} as const;

export const respondToOrganizationInvitation = defineOperation({
  method: "patch",
  path: INVITATION_ROUTE,
  summary: "Accept or decline an invitation",
  description:
    "Lets the invited user accept (joining the organization as a member) or decline a pending invitation. Only the invitee may respond: the account an invitation by user id was made out to, or, for an invitation made out to an e-mail address, the account that holds that address as its verified e-mail address (an account that registered the address without verifying it is refused like any other account, and does not see the invitation in `GET /api/me/invitations` either). Accepting is refused while the caller's e-mail address is unverified (`error: email_verification_required`: anyone can register an address they do not own, so only a verified address says the account is the person the invitation was meant for), once the caller reached the membership limit, and while the organization requires multi-factor authentication of its members and the caller has no verified MFA factor (`error: mfa_required`). A refused acceptance leaves the invitation pending, so the caller can verify their address or enable MFA and accept it then.",
  tags: [API_TAGS.organizations],
  auth: requireAuth({ schemes: sessionSchemes, notes: "Only the invited user may respond to an invitation." }),
  request: {
    params: invitationParams,
    body: {
      lenientContentType: true,
      schema: z
        .object({ action: z.enum(["accept", "decline"]).openapi({ example: "accept" }) })
        .openapi("RespondToOrganizationInvitationRequest"),
    },
  },
  responses: {
    200: {
      description: "The invitation was accepted or declined",
      schema: z.object({
        success: z.literal(true),
        message: z.string(),
        data: z.object({ invitation: OrganizationInvitation.optional() }),
      }),
    },
    ...validationErrorResponse,
    401: sessionErrorResponses[401],
    403: {
      description:
        "The account is disabled, the caller is not the invitee, the caller's e-mail address is unverified (`error: email_verification_required`), or the organization requires multi-factor authentication and the caller has none (`error: mfa_required`)",
      schema: ErrorResponse,
    },
    404: { description: "No such invitation in this organization", schema: ErrorResponse },
    409: { description: "The caller reached the organization membership limit", schema: ErrorResponse },
    500: { description: "Failed to respond to the invitation", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db, redis } = ctx.context;
    const { organization_id, invitation_id } = ctx.params;
    const { action } = ctx.body;

    // Look up the invitation first to verify it belongs to this organization
    const invitation = await lookupInvitation(db, invitation_id);
    if (!invitation) {
      return ctx.json(404, { success: false, message: "Invitation not found" });
    }
    if (invitation.organization_id !== organization_id) {
      return ctx.json(404, { success: false, message: "Invitation does not belong to this organization" });
    }

    let result: RespondToInvitationResult;
    try {
      result = await db.transaction().execute(async (trx): Promise<RespondToInvitationResult> => {
        // Read from the row, not the session's claims, and locked: one
        // account's answers to several invitations run one after another.
        const responder: InvitationResponder | null = await loadInvitationResponder(trx, user.uid, { lock: true });
        // Only the invitee can respond to the invitation
        if (!responder || !mayRespondToInvitation(invitation, responder)) {
          throw new NotTheInviteeError();
        }
        // Check if user has reached the maximum number of organization memberships when accepting
        if (action === "accept") {
          // Declining stays open to unverified accounts: it grants nothing.
          if (!responder.email_verified) {
            throw new EmailVerificationRequiredError();
          }
          const exceededMembershipLimit = await hasUserExceededMaximumOrgMemberships(trx, user.uid);
          if (exceededMembershipLimit) {
            throw new ExceededMembershipLimitError();
          }
          if (await wouldJoiningViolateOrganizationMfaRequirement(trx, organization_id, user.uid)) {
            throw new OrganizationRequiresMfaError();
          }
        }
        return await respondToInvitation(trx, invitation_id, responder, action);
      });

      if (!result.success) {
        return ctx.json(400, { success: false, message: result.message });
      }

      await recordAuditEvent(db, {
        event_type: action === "accept" ? "organization.invitation_accepted" : "organization.invitation_declined",
        actor: user,
        subject: user,
        organization_id,
        request: ctx.request,
        details: { invitation_id, invitee_identified_by: invitationInviteeKind(invitation) },
      });

      if (action === "accept") {
        try {
          await sendTeamInvitationAcceptedEmail({
            db,
            organization_id,
            inviter_uid: invitation.inviter_uid,
            accepter_uid: user.uid,
            redis,
          });
        } catch (emailError: unknown) {
          await captureServerException(db, emailError, {
            op_name: "PATCH_respond_to_invitation_handler.sendTeamInvitationAcceptedEmail",
            route: INVITATION_ROUTE,
            uid: user.uid,
            context: { organization_id, invitation_id, nonFatal: true },
          });
        }
      }
    } catch (e: unknown) {
      if (e instanceof NotTheInviteeError) {
        return ctx.json(403, NOT_THE_INVITEE);
      }
      if (e instanceof EmailVerificationRequiredError) {
        return ctx.json(403, {
          success: false,
          error: "email_verification_required",
          message:
            "Verify your e-mail address before you accept this invitation: follow the link we e-mailed you, or send a new one from the banner at the top of the page. The invitation stays pending until then.",
        });
      }
      if (e instanceof OrganizationRequiresMfaError) {
        return ctx.json(403, {
          success: false,
          error: "mfa_required",
          message:
            "This organization requires multi-factor authentication. Enable it on your account's MFA page, then accept the invitation again.",
        });
      }
      if (e instanceof ExceededMembershipLimitError) {
        return ctx.json(409, {
          success: false,
          message: `You have reached the maximum number of organization memberships (${MAXIMUM_USER_ORGANIZATIONS}). Please leave an organization before accepting this invitation.`,
        });
      }
      await captureServerException(db, e, {
        op_name: "PATCH_respond_to_invitation_handler.respondToInvitation",
        route: INVITATION_ROUTE,
        uid: user.uid,
        context: { organization_id, invitation_id, action },
      });
      return ctx.json(500, { success: false, message: "Failed to respond to invitation" });
    }

    return ctx.json(200, {
      success: true,
      message: result.message,
      data: { invitation: result.invitation ? toOrganizationInvitationResource(result.invitation) : undefined },
    });
  },
});
