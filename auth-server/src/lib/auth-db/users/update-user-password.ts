import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { hashPasswordV3, LATEST_PASSWORD_HASH_VERSION } from "@/lib/hash_password";
import { consumePasswordResetTokensForUser } from "./consume-password-reset-tokens-for-user";

/**
 * Sets a user's password. Every password change goes through here, so it
 * also ends the user's outstanding password reset links
 * (`consumePasswordResetTokensForUser`) in the same transaction: a link sent
 * before the change must not be able to set the password afterwards.
 *
 * Runs in the caller's transaction when given one (the reset flow), else in
 * a transaction of its own, so the links, the old password row and the new
 * one change together. The links are consumed before `passwords` is touched,
 * the lock order of the reset flow.
 */
export async function updateUserPassword(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  uid: string,
  newPlaintextPassword: string,
  debug: boolean = false,
): Promise<void> {
  if (debug) {
    console.log(`[updateUserPassword] Updating password for uid: ${uid}`);
  }

  const hashedPassword: string = await hashPasswordV3(newPlaintextPassword);

  const writePassword = async (trx: Kysely<AuthDatabase>): Promise<void> => {
    await consumePasswordResetTokensForUser(trx, uid, debug);

    await trx
      .deleteFrom("passwords")
      .where("uid", "=", uid)
      .execute();

    await trx
      .insertInto("passwords")
      .values({
        uid,
        password: hashedPassword,
        password_hash_version: LATEST_PASSWORD_HASH_VERSION,
        created_at: Date.now(),
      })
      .executeTakeFirstOrThrow();
  };

  // Kysely throws on nested .transaction() calls, so only open one when the
  // caller is not already in one.
  if (db.isTransaction) {
    await writePassword(db);
  } else {
    await db.transaction().execute(writePassword);
  }

  if (debug) {
    console.log(`[updateUserPassword] Password updated for uid: ${uid}`);
  }
}

export default updateUserPassword;
