import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "../auth-database-types";
import type { OrganizationID } from "@schemavaults/auth-common";
import type { OrganizationInvitationDefinition, OrganizationInvitationStatus } from "./organization-invitation-definition";
import { ORGANIZATION_INVITATION_COLUMNS, toOrganizationInvitationDefinition } from "./invitation-row";

/**
 * An invitation with what the database knows about its parties. This is
 * not what the organization's owners may see: `toOrganizationInvitationListEntry()`
 * (lib/api/domain-schemas/organization-invitation-resource.ts) decides that.
 */
export interface OrganizationInvitationWithUserData extends OrganizationInvitationDefinition {
  inviter_email: string;
  /**
   * Whether the account the invitation is bound to verified its e-mail
   * address; null when it is bound to none (an invitation by e-mail
   * address that nobody answered yet).
   */
  invitee_account_email_verified: boolean | null;
}

export interface ListOrganizationInvitationsOptions {
  status?: OrganizationInvitationStatus;
}

export async function listOrganizationInvitations(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  organization_id: OrganizationID,
  options: ListOrganizationInvitationsOptions = {},
  debug: boolean = false
): Promise<readonly OrganizationInvitationWithUserData[]> {
  if (debug) {
    console.log(
      `[listOrganizationInvitations] Listing invitations for org=${organization_id}, status=${options.status ?? "all"}`
    );
  }

  try {
    let query = db
      .selectFrom("organization_invitations")
      .innerJoin("users as inviter", "organization_invitations.inviter_uid", "inviter.uid")
      // LEFT: an invitation by e-mail address names no account until it is answered.
      .leftJoin("users as invitee", "organization_invitations.invitee_uid", "invitee.uid")
      .where("organization_invitations.organization_id", "=", organization_id)
      .select([
        ...ORGANIZATION_INVITATION_COLUMNS,
        "invitee.uid as invitee_account_uid",
        "invitee.email_verified as invitee_account_email_verified",
        "inviter.email as inviter_email",
      ])
      .orderBy("organization_invitations.created_at", "desc");

    if (options.status) {
      query = query.where("organization_invitations.status", "=", options.status);
    }

    const rows = await query.execute();

    const invitations: OrganizationInvitationWithUserData[] = rows.map((row) => ({
      ...toOrganizationInvitationDefinition(row),
      inviter_email: row.inviter_email,
      invitee_account_email_verified:
        row.invitee_account_uid === null ? null : row.invitee_account_email_verified === true,
    }));

    if (debug) {
      console.log(
        `[listOrganizationInvitations] Found ${invitations.length} invitations for org=${organization_id}`
      );
    }

    return invitations;
  } catch (e: unknown) {
    console.error("[listOrganizationInvitations] Failed to list invitations:", e);
    throw new Error("Failed to list organization invitations");
  }
}

export default listOrganizationInvitations;
