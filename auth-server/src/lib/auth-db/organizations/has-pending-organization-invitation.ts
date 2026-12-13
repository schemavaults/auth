import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { OrganizationID } from "@schemavaults/auth-common";
import type { AuthDatabase } from "../auth-database-types";
import type { InvitationInvitee } from "./invitation-invitee";

/**
 * Whether the organization has a pending, unexpired invitation made out to
 * exactly this invitee: the same user id, or the same e-mail address.
 *
 * An invitation by user id and one by e-mail address never match each
 * other, even when the address is that account's. Treating them as one
 * would tell the inviter which address belongs to which user id.
 */
export async function hasPendingOrganizationInvitation(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  organization_id: OrganizationID,
  invitee: InvitationInvitee,
  now: number = Date.now(),
): Promise<boolean> {
  const pending = db
    .selectFrom("organization_invitations")
    .where("organization_id", "=", organization_id)
    .where("status", "=", "pending")
    .where("expires_at", ">", now)
    .select("invitation_id")
    .limit(1);
  const row = await (invitee.kind === "uid"
    ? pending.where("invitee_uid", "=", invitee.uid).where("invitee_email", "is", null)
    : pending.where("invitee_uid", "is", null).where("invitee_email", "=", invitee.email)
  ).executeTakeFirst();
  return row !== undefined;
}

export default hasPendingOrganizationInvitation;
