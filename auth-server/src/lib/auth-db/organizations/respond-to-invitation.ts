import type { Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "../auth-database-types";
import type { OrganizationInvitationDefinition, OrganizationInvitationStatus } from "./organization-invitation-definition";
import { mayRespondToInvitation, type InvitationResponder } from "./invitation-invitee";
import { lookupInvitation } from "./lookup-invitation";
import { revokeSupersededOrganizationInvitations } from "./revoke-superseded-organization-invitations";

export type InvitationResponseAction = "accept" | "decline";

export interface RespondToInvitationResult {
  success: boolean;
  message: string;
  invitation?: OrganizationInvitationDefinition;
}

/**
 * Accepts or declines an invitation as `responder`, inside the caller's
 * transaction.
 *
 * The answer binds the invitation to the responder's account
 * (`invitee_uid`), which an invitation made out to an e-mail address does
 * not have until then. Accepting adds the membership, unless the account
 * already holds one in the organization, and revokes the organization's
 * other pending invitations of the same account (one by user id and one by
 * e-mail address can both be pending).
 */
export async function respondToInvitation(
  db: Transaction<AuthDatabase>,
  invitation_id: string,
  responder: InvitationResponder,
  action: InvitationResponseAction,
  debug: boolean = false
): Promise<RespondToInvitationResult> {
  if (debug) {
    console.log(
      `[respondToInvitation] User ${responder.uid} responding to invitation ${invitation_id} with action: ${action}`
    );
  }

  // Look up the invitation
  const invitation = await lookupInvitation(db, invitation_id, debug);

  if (!invitation) {
    return {
      success: false,
      message: "Invitation not found",
    };
  }

  // Verify the invitee is the one responding
  if (!mayRespondToInvitation(invitation, responder)) {
    return {
      success: false,
      message: "You are not authorized to respond to this invitation",
    };
  }

  // Check if invitation is still pending
  if (invitation.status !== "pending") {
    return {
      success: false,
      message: `Cannot respond to invitation with status: ${invitation.status}`,
    };
  }

  // Check if invitation has expired
  const now = Date.now();
  if (invitation.expires_at <= now) {
    // Update status to expired
    await db
      .updateTable("organization_invitations")
      .set({ status: "expired", responded_at: now })
      .where("invitation_id", "=", invitation_id)
      .where("status", "=", "pending")
      .execute();

    return {
      success: false,
      message: "Invitation has expired",
    };
  }

  const newStatus: OrganizationInvitationStatus = action === "accept" ? "accepted" : "declined";

  try {
    // Update invitation status. Conditional on it still being pending: an
    // administrator's direct assignment (assignOrganizationMembership) may
    // have revoked it since the lookup above, and accepting it anyway would
    // add a second membership row.
    const updateResult = await db
      .updateTable("organization_invitations")
      .set({ status: newStatus, responded_at: now, invitee_uid: responder.uid })
      .where("invitation_id", "=", invitation_id)
      .where("status", "=", "pending")
      .executeTakeFirst();

    if (!updateResult || updateResult.numUpdatedRows === BigInt(0)) {
      return {
        success: false,
        message: "Invitation is no longer pending",
      };
    }

    // If accepting, create the membership
    if (action === "accept") {
      await revokeSupersededOrganizationInvitations(db, {
        organization_id: invitation.organization_id,
        uid: responder.uid,
        email: responder.email,
        except_invitation_id: invitation_id,
        now,
      });

      const existingMembership = await db
        .selectFrom("organization_membership_roles")
        .where("organization_id", "=", invitation.organization_id)
        .where("uid", "=", responder.uid)
        .select("membership_declaration_id")
        .executeTakeFirst();

      if (!existingMembership) {
        const membership_declaration_id = crypto.randomUUID();
        await db
          .insertInto("organization_membership_roles")
          .values({
            membership_declaration_id,
            organization_id: invitation.organization_id,
            uid: responder.uid,
            role: "member",
            created_at: now,
          })
          .executeTakeFirstOrThrow();

        if (debug) {
          console.log(
            `[respondToInvitation] Created membership for user ${responder.uid} in org ${invitation.organization_id}`
          );
        }
      }
    }

    const updatedInvitation: OrganizationInvitationDefinition = {
      ...invitation,
      invitee_uid: responder.uid,
      status: newStatus,
      responded_at: now,
    };

    if (debug) {
      console.log(
        `[respondToInvitation] Successfully ${action}ed invitation ${invitation_id}`
      );
    }

    return {
      success: true,
      message: action === "accept"
        ? "Successfully joined the organization"
        : "Invitation declined",
      invitation: updatedInvitation,
    };
  } catch (e: unknown) {
    console.error("[respondToInvitation] Failed to respond to invitation:", e);
    throw new Error("Failed to respond to invitation", { cause: e });
  }
}

export default respondToInvitation;
