import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "../auth-database-types";
import type { OrganizationInvitationDefinition } from "./organization-invitation-definition";
import { toOrganizationInvitationDefinition } from "./invitation-row";

export async function lookupInvitation(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  invitation_id: string,
  debug: boolean = false
): Promise<OrganizationInvitationDefinition | null> {
  if (debug) {
    console.log(`[lookupInvitation] Looking up invitation: ${invitation_id}`);
  }

  try {
    const row = await db
      .selectFrom("organization_invitations")
      .where("invitation_id", "=", invitation_id)
      .selectAll()
      .executeTakeFirst();

    if (!row) {
      if (debug) {
        console.log(`[lookupInvitation] Invitation not found: ${invitation_id}`);
      }
      return null;
    }

    const invitation: OrganizationInvitationDefinition = toOrganizationInvitationDefinition(row);

    if (debug) {
      console.log(`[lookupInvitation] Found invitation: ${invitation.invitation_id}`);
    }

    return invitation;
  } catch (e: unknown) {
    console.error("[lookupInvitation] Failed to lookup invitation:", e);
    throw new Error("Failed to lookup invitation");
  }
}

export default lookupInvitation;
