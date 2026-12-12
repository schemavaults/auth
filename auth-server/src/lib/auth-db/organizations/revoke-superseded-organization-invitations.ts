import { normalizeEmail, type OrganizationID } from "@schemavaults/auth-common";
import type { Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "../auth-database-types";

export interface RevokeSupersededOrganizationInvitationsParams {
  organization_id: OrganizationID;
  /** The account that became a member. */
  uid: string;
  /** That account's e-mail address. */
  email: string;
  /** An invitation to leave alone: the one being accepted. */
  except_invitation_id?: string;
  now?: number;
}

/**
 * Revokes the pending invitations of an organization that an account
 * which just became its member could still accept: those made out to its
 * user id and those made out to its e-mail address. Accepting one later
 * would add a second membership row.
 *
 * The address is matched whether or not it is verified: the account is a
 * member now, and no other account can hold the address while it exists.
 *
 * Returns the ids of the invitations it revoked.
 */
export async function revokeSupersededOrganizationInvitations(
  trx: Transaction<AuthDatabase>,
  { organization_id, uid, email, except_invitation_id, now = Date.now() }: RevokeSupersededOrganizationInvitationsParams,
): Promise<readonly string[]> {
  const address: string = normalizeEmail(email);
  let query = trx
    .updateTable("organization_invitations")
    .set({ status: "revoked", responded_at: now })
    .where("organization_id", "=", organization_id)
    .where("status", "=", "pending")
    .where((eb) =>
      eb.or([
        eb("invitee_uid", "=", uid),
        eb.and([eb("invitee_uid", "is", null), eb("invitee_email", "=", address)]),
      ]),
    );
  if (except_invitation_id !== undefined) {
    query = query.where("invitation_id", "!=", except_invitation_id);
  }
  const rows = await query.returning("invitation_id").execute();
  return rows.map((row) => row.invitation_id);
}

export default revokeSupersededOrganizationInvitations;
