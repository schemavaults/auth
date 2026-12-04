import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { validatePasswordResetToken } from "./validate-password-reset-token";
import { consumePasswordResetTokensForUser } from "./consume-password-reset-tokens-for-user";
import { updateUserPassword } from "./update-user-password";
import { invalidateAllTokensForUser } from "./invalidate-all-tokens-for-user";
import { tokensValidAfterRevokingAt } from "./is-token-iat-revoked";

export interface ConsumedPasswordResetToken {
  uid: string;
  /**
   * The user's new `tokens_valid_after` watermark (unix seconds): the first
   * second whose tokens are valid. Tokens minted before it, in the reset's
   * own second included, are revoked.
   */
  tokens_valid_after: number;
}

/**
 * Thrown inside the transaction when another request consumed the presented
 * token first, so the transaction rolls back: a reset that lost the race
 * must not consume links issued since (e.g. one the user just requested).
 */
class PasswordResetTokenAlreadyConsumed extends Error {}

/**
 * Atomically validates a password reset token, consumes it together with
 * every other unused reset token of the same user, and writes the new
 * password — all inside a single database transaction.
 *
 * Consuming the user's other links ends every reset link sent before this
 * one: someone who also got hold of an older link (a forwarded or leaked
 * e-mail, a mailbox they had access to) cannot use it to take the password
 * back after the user reset it.
 *
 * The conditional consume UPDATE (guarded by `used_at IS NULL`) is the
 * single source of truth for single use: if a concurrent request consumed
 * the token (directly, or with another link of the same user) between our
 * SELECT and our UPDATE, the token is missing from the consumed ids and we
 * roll back *before* hashing or writing the new password. If the password
 * write fails, the transaction rolls back and every link stays valid for a
 * legitimate retry.
 *
 * Returns `{ uid, tokens_valid_after }` on success, `null` for every
 * reject case (token not found, expired, already consumed, or lost-race).
 */
export async function validateAndConsumePasswordResetToken(
  db: Kysely<AuthDatabase>,
  rawToken: string,
  newPlaintextPassword: string,
  debug: boolean = false,
): Promise<ConsumedPasswordResetToken | null> {
  try {
    return await db.transaction().execute(async (trx) => {
      const valid = await validatePasswordResetToken(trx, rawToken, debug);
      if (!valid) return null;

      const consumed: string[] = await consumePasswordResetTokensForUser(
        trx,
        valid.uid,
        debug,
      );
      if (!consumed.includes(valid.token_id)) {
        throw new PasswordResetTokenAlreadyConsumed();
      }

      // Also consumes the user's unused reset links, as every password
      // change does; the statement above already took them all.
      await updateUserPassword(trx, valid.uid, newPlaintextPassword, debug);

      // Revoke every token previously issued for this uid by bumping the
      // per-user `tokens_valid_after` watermark. Inside the same transaction
      // as the password write so a stolen refresh token cannot outlive the
      // password change. The watermark is past the current second: a token
      // minted in it (e.g. by a refresh racing this transaction) is revoked
      // too, since `iat` cannot tell whether it came before the reset.
      const tokens_valid_after: number = tokensValidAfterRevokingAt(Date.now());
      await invalidateAllTokensForUser(trx, valid.uid, tokens_valid_after, debug);

      return { uid: valid.uid, tokens_valid_after };
    });
  } catch (e: unknown) {
    if (e instanceof PasswordResetTokenAlreadyConsumed) {
      if (debug) {
        console.warn(
          "[validateAndConsumePasswordResetToken] Lost race to consume token",
        );
      }
      return null;
    }
    throw e;
  }
}

export default validateAndConsumePasswordResetToken;
