import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import isValidUuid from "@/lib/is-valid-uuid";

/** Whether an account may still back the tokens that name it. */
export interface UserAccountStatus {
  disabled: boolean;
  /**
   * The account's `tokens_valid_after` watermark in unix seconds (`0` =
   * unset); see `isTokenIatRevoked`.
   */
  tokens_valid_after: number;
}

/**
 * The live `disabled` flag and `tokens_valid_after` watermark of an
 * account, or null when no account has the uid (it was deleted: uids are
 * tombstoned, never reassigned). Used where a token names an account other
 * than its own user, such as a delegated token's actor, whose state the
 * token's claims cannot carry.
 */
export async function getUserAccountStatus(
  db: Kysely<AuthDatabase>,
  uid: string,
): Promise<UserAccountStatus | null> {
  if (!isValidUuid(uid)) {
    throw new TypeError("Invalid uid: expected a valid UUID");
  }

  const row = await db
    .selectFrom("users")
    .where("uid", "=", uid)
    .select(["disabled", "tokens_valid_after"])
    .executeTakeFirst();
  if (!row) {
    return null;
  }

  const watermark: unknown = row.tokens_valid_after;
  return {
    disabled: row.disabled === true,
    tokens_valid_after:
      watermark === null || watermark === undefined
        ? 0
        : typeof watermark === "string"
          ? parseInt(watermark, 10)
          : Number(watermark),
  };
}

export default getUserAccountStatus;
