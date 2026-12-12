import { inviteMemberInputModes } from "@schemavaults/auth-common";
import { z, requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { OrganizationInvitation, organizationIdParams } from "@/lib/api/domain-schemas/organizations";
import { toOrganizationInvitationResource } from "@/lib/api/domain-schemas/organization-invitation-resource";
import {
  ErrorResponse,
  RateLimitedResponse,
  sessionErrorResponses,
  validationErrorResponse,
} from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import {
  PendingOrganizationInvitationExistsError,
  createOrganizationInvitation,
  hasOrganizationMembershipRow,
  hasPendingOrganizationInvitation,
  inviteeByEmail,
  type InvitationInvitee,
  type OrganizationInvitationDefinition,
} from "@/lib/auth-db/organizations";
import { getUserByUID, type UserDocument } from "@/lib/auth-db/users";
import captureServerException from "@/lib/captureServerException";
import recordAuditEvent from "@/lib/audit-log/record-audit-event";
import { sendTeamInvitationEmailAfterResponse } from "@/lib/mail/send-team-invitation-email-after-response";
import {
  ORGANIZATION_INVITATION_INVITEE_EMAIL_RATE_LIMIT,
  ORGANIZATION_INVITATION_INVITEE_RATE_LIMIT,
  ORGANIZATION_INVITATION_INVITER_RATE_LIMIT,
  ORGANIZATION_INVITATION_ORGANIZATION_RATE_LIMIT,
  checkRateLimit,
  checkRateLimits,
  rateLimitResponse,
} from "@/lib/rate-limit";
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
    uid: z.guid().optional().openapi({
      description: "The invitee's user id. Only when the invitation was made out to a user id.",
    }),
    email: z.email().optional().openapi({
      description:
        "The address the invitation was made out to, lowercased. Only when it was made out to an e-mail address: the address of an account invited by user id is never returned.",
    }),
    email_verified: z.boolean().optional().openapi({
      description:
        "Whether the invitee verified their e-mail address; they cannot accept until they do. Only when the invitation was made out to a user id: nothing is said about the account behind an invited address, not even whether there is one.",
    }),
  })
  .openapi("InvitedUser");

const BUDGETS: string = [
  `${ORGANIZATION_INVITATION_INVITER_RATE_LIMIT.maxAttempts} requests an hour per inviter`,
  `${ORGANIZATION_INVITATION_ORGANIZATION_RATE_LIMIT.maxAttempts} an hour per organization`,
  `${ORGANIZATION_INVITATION_INVITEE_RATE_LIMIT.maxAttempts} invitations a day per invitee (per user id, and separately per e-mail address whether or not an account holds it)`,
].join(", ");

export const createOrganizationInvitationOperation = defineOperation({
  method: "post",
  path: INVITATIONS_ROUTE,
  summary: "Invite a user to an organization",
  description:
    "Creates a pending invitation, made out either to a user id or to an e-mail address. Organization owners and platform administrators only.\n\n" +
    "**By e-mail address** (`input_mode: email`) the invitation is made out to the address itself and the answer is the same whether or not an account is registered with it: the invitation is created, listed and revocable either way, and nothing about an account (its existence, its user id, whether its address is verified) is returned. The account that holds the address as its *verified* e-mail address is e-mailed and may accept or decline; if there is none yet, the invitation waits for whoever registers and verifies the address before it expires. An account that registered the address without verifying it never sees the invitation: anyone can register an address they do not own.\n\n" +
    "**By user id** (`input_mode: uid`) the invitation is made out to that account, which is e-mailed. The account's e-mail address is never returned; `invitee.email_verified` says whether the invitee can accept yet (accepting requires a verified address).\n\n" +
    "Refused with 409 when the invitee already is a member (as the member list shows) or already has a pending invitation made out the same way. " +
    `Rate limited: ${BUDGETS}. The invitee budgets count invitations sent, so revoking an invitation and sending it again spends them too.`,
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
      description:
        "The invitation was created. For an invitation by e-mail address this says nothing about whether an account holds the address.",
      schema: z.object({
        success: z.literal(true),
        message: z.string(),
        data: z.object({ invitation: OrganizationInvitation, invitee: InvitedUser }),
      }),
    },
    ...validationErrorResponse,
    ...sessionErrorResponses,
    404: { description: "No user has that user id (`input_mode: uid` only)", schema: ErrorResponse },
    409: {
      description:
        "The invitee is already a member of the organization, or already has a pending invitation made out the same way",
      schema: ErrorResponse,
    },
    429: {
      description: `Too many invitations: ${BUDGETS}`,
      schema: RateLimitedResponse,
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

    // Only now, so that a caller who may not invite cannot spend the
    // organization's budget. The inviter's own budget first: a request
    // refused for the organization still costs them.
    const refused = await checkRateLimits(redis.client, [
      { config: ORGANIZATION_INVITATION_INVITER_RATE_LIMIT, identifiers: { uid: user.uid } },
      { config: ORGANIZATION_INVITATION_ORGANIZATION_RATE_LIMIT, identifiers: { organization_id } },
    ]);
    if (refused) {
      return rateLimitResponse(refused);
    }

    // An invitation by user id is made out to that account. One by e-mail
    // address is made out to the address, and from here on must do the
    // same work and give the same answer whether or not an account holds
    // it: no account is looked up before the response (see
    // sendTeamInvitationEmailAfterResponse()).
    let invitee: InvitationInvitee;
    let invitedAccount: UserDocument | null = null;
    try {
      if (input_mode === "uid") {
        invitedAccount = await getUserByUID(db, identifier);
        if (!invitedAccount) {
          return ctx.json(404, { success: false, message: "No user found with that ID" });
        }
        invitee = { kind: "uid", uid: invitedAccount.uid };
      } else {
        invitee = inviteeByEmail(identifier);
      }

      // Neither refusal tells the inviter anything new: the member list
      // shows every member's user id and e-mail address, and the
      // invitation list shows every pending invitation the way it was made
      // out. (A pending invitation of the same person made out the other
      // way does not count, or the 409 would link an address to a user id.)
      if (await hasOrganizationMembershipRow(db, organization_id, invitee)) {
        return ctx.json(409, { success: false, message: "User is already a member of this organization" });
      }
      if (await hasPendingOrganizationInvitation(db, organization_id, invitee)) {
        return ctx.json(409, {
          success: false,
          message:
            invitee.kind === "email"
              ? "There is already a pending invitation for this email address"
              : "There is already a pending invitation for this user",
        });
      }
    } catch (e: unknown) {
      await captureServerException(db, e, {
        op_name: "POST_create_invitation_handler.lookupInvitee",
        route: INVITATIONS_ROUTE,
        uid: user.uid,
        context: { organization_id, input_mode },
      });
      return ctx.json(500, { success: false, message: "Failed to lookup user" });
    }

    // One e-mail per invitation created, so this bounds the mail an
    // invitee gets from every organization together, also across revoke
    // and re-invite. By address it is counted for the address whether or
    // not an account holds it; the two budgets are separate on purpose
    // (see the configs).
    const inviteeLimit = await (invitee.kind === "uid"
      ? checkRateLimit(redis.client, ORGANIZATION_INVITATION_INVITEE_RATE_LIMIT, { uid: invitee.uid })
      : checkRateLimit(redis.client, ORGANIZATION_INVITATION_INVITEE_EMAIL_RATE_LIMIT, { email: invitee.email }));
    if (!inviteeLimit.allowed) {
      return rateLimitResponse(inviteeLimit);
    }

    let invitation: OrganizationInvitationDefinition;
    try {
      invitation = await createOrganizationInvitation(db, { organization_id, inviter_uid: user.uid, invitee });
    } catch (e: unknown) {
      if (e instanceof PendingOrganizationInvitationExistsError) {
        // Lost a race with another request for the same invitee.
        return ctx.json(409, { success: false, message: "There is already a pending invitation for this invitee" });
      }
      await captureServerException(db, e, {
        op_name: "POST_create_invitation_handler.createOrganizationInvitation",
        route: INVITATIONS_ROUTE,
        uid: user.uid,
        context: { organization_id, input_mode },
      });
      return ctx.json(500, { success: false, message: "Failed to create invitation" });
    }

    await recordAuditEvent(db, {
      event_type: "organization.invitation_sent",
      actor: user,
      subject: invitee.kind === "uid" ? { uid: invitee.uid, email: invitedAccount?.email } : { email: invitee.email },
      organization_id,
      request: ctx.request,
      details: { invitation_id: invitation.invitation_id, invitee_identified_by: invitee.kind },
    });

    sendTeamInvitationEmailAfterResponse({
      organization_id,
      inviter_uid: user.uid,
      invitee,
      invitation_id: invitation.invitation_id,
      route: INVITATIONS_ROUTE,
    });

    if (invitee.kind === "email") {
      return ctx.json(201, {
        success: true,
        message: `Invitation created for ${invitee.email}. If that is the verified e-mail address of an account, the invitation was e-mailed to it; otherwise it waits for them to register and verify that address.`,
        data: { invitation: toOrganizationInvitationResource(invitation), invitee: { email: invitee.email } },
      });
    }

    const invitee_email_verified: boolean = invitedAccount?.email_verified === true;
    return ctx.json(201, {
      success: true,
      message: invitee_email_verified
        ? "Invitation created successfully"
        : "Invitation created. This user has not verified their e-mail address yet and cannot accept until they do.",
      data: {
        invitation: toOrganizationInvitationResource(invitation),
        invitee: { uid: invitee.uid, email_verified: invitee_email_verified },
      },
    });
  },
});
