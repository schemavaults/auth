import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

/**
 * Marks every unused password reset token of a user as consumed (sets
 * `used_at`), so none of the user's outstanding reset links can set a
 * password any more, and returns the ids of the tokens this call consumed.
 *
 * One UPDATE, guarded by `used_at IS NULL`, consumes the presented link and
 * every other one together. Concurrent callers for the same user therefore
 * contend for the same rows in one statement instead of each locking its own
 * link first and then waiting for the other's (a deadlock), and a caller that
 * loses the race sees its link missing from the returned ids. Callers that
 * also write the password consume the links first, before touching
 * `passwords`, so every path takes the locks in the same order.
 *
 * Expired links are consumed too: they are already unusable, and marking
 * them leaves no unused row behind for the user.
 */
export async function consumePasswordResetTokensForUser(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  uid: string,
  debug: boolean = false,
): Promise<string[]> {
  const rows = await db
    .updateTable("password_reset_tokens")
    .set({ used_at: Date.now() })
    .where("uid", "=", uid)
    .where("used_at", "is", null)
    .returning("token_id")
    .execute();

  const token_ids: string[] = rows.map((row) => row.token_id);

  if (debug) {
    console.log(
      `[consumePasswordResetTokensForUser] uid=${uid} consumed=${token_ids.length}`,
    );
  }

  return token_ids;
}

export default consumePasswordResetTokensForUser;
