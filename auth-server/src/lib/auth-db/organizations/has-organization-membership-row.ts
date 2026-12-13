import { normalizeEmail, type OrganizationID } from "@schemavaults/auth-common";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import { sql } from "@/sql";
import type { AuthDatabase } from "../auth-database-types";
import type { InvitationInvitee } from "./invitation-invitee";

/**
 * Whether the invitee holds a membership row in the organization: the
 * account itself, or the account registered with the e-mail address.
 *
 * It reads the rows the organization's member list is built from
 * (`listOrganizationMembers()`, which shows every member's e-mail address
 * and user id to the owners), so "already a member" tells an inviter
 * nothing that list does not. One query either way: an address without an
 * account costs the same as one with.
 */
export async function hasOrganizationMembershipRow(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  organization_id: OrganizationID,
  invitee: InvitationInvitee,
): Promise<boolean> {
  const memberships = db
    .selectFrom("organization_membership_roles")
    .innerJoin("users", "users.uid", "organization_membership_roles.uid")
    .where("organization_membership_roles.organization_id", "=", organization_id)
    .select("organization_membership_roles.membership_declaration_id")
    .limit(1);
  const row = await (invitee.kind === "uid"
    ? memberships.where("users.uid", "=", invitee.uid)
    : memberships.where(sql<string>`LOWER(users.email)`, "=", normalizeEmail(invitee.email))
  ).executeTakeFirst();
  return row !== undefined;
}

export default hasOrganizationMembershipRow;
