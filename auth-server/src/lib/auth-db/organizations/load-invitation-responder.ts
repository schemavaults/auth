import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "../auth-database-types";
import type { InvitationResponder } from "./invitation-invitee";

/**
 * The account answering (or listing) invitations, read from its USERS row:
 * a session's claims can be stale, and whether the address is verified
 * decides which invitations by e-mail address are the account's. Null when
 * no account has the uid.
 */
export async function loadInvitationResponder(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  uid: string,
  options: { /** Lock the row: serializes one account's answers within a transaction. */ lock?: boolean } = {},
): Promise<InvitationResponder | null> {
  const query = db
    .selectFrom("users")
    .where("uid", "=", uid)
    .select(["uid", "email", "email_verified"]);
  const row = await (options.lock ? query.forUpdate() : query).executeTakeFirst();
  if (!row) return null;
  return { uid: row.uid, email: row.email, email_verified: row.email_verified === true };
}

export default loadInvitationResponder;
