import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

/**
 * Whether the account's `USERS.email_verified` is set, read from the row
 * (token claims can be stale). False when no account has the uid.
 *
 * Registration creates accounts unverified, and an address can be
 * registered by anyone who types it, so only a verified address says who
 * owns the account. Addresses never change once registered, so the flag
 * only ever goes from false to true: a stale read can refuse, never admit.
 */
export async function isUserEmailVerified(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  uid: string,
): Promise<boolean> {
  const row = await db.selectFrom("users").where("uid", "=", uid).select("email_verified").executeTakeFirst();
  return row?.email_verified === true;
}

export default isUserEmailVerified;
