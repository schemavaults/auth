import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { revokeDelegatedTokensIssuedToClientApp } from "@/lib/auth-db/token-revocations/revoke-delegated-tokens-issued-to-client-app";
import isValidUuid from "@/lib/is-valid-uuid";
import { DISABLED_USER_TOKENS_VALID_AFTER } from "./is-token-iat-revoked";

export class UserNotFoundError extends Error {
  public constructor(uid: string) {
    super(`User not found with uid ${uid}`);
    this.name = "UserNotFoundError";
  }
}

/**
 * Disables or re-enables an account.
 *
 * Disabling also revokes every session and token of the account: the
 * route guards read `disabled` from the token claims, not the live row, so
 * flipping the column alone would leave a stolen refresh-token cookie
 * working until it expires. In the same transaction, the account's
 * `tokens_valid_after` watermark is pinned to
 * `DISABLED_USER_TOKENS_VALID_AFTER`, which revokes every token it has,
 * whatever its `iat`, for as long as it stays disabled.
 *
 * Disabling a client app's SERVICE ACCOUNT also revokes, in the same
 * transaction, the delegated (RFC 8693) tokens on record that the app
 * exchanged for its users: the service account is their actor, but their
 * `sub` is the user, so the watermark above does not reach them
 * (`revokeDelegatedTokensIssuedToClientApp`). Introspection checks the
 * actor's account as well, for tokens the record missed.
 *
 * Re-enabling moves a pinned watermark down to the current time, so tokens
 * minted before the account was re-enabled stay revoked and the user has to
 * log in again. Re-enabling an account that is not disabled leaves its
 * watermark (and so its sessions) alone.
 *
 * Callers must drop the route guards' cached watermark afterwards
 * (`invalidateUserTokensValidAfterCache`) so this applies immediately
 * instead of after the cache TTL.
 */
export async function setUserDisabled(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  uid: string,
  disabled: boolean,
  debug: boolean = false,
): Promise<void> {
  if (!isValidUuid(uid)) {
    throw new Error("Invalid user UUID to set disabled state!");
  }

  if (debug) {
    console.log(
      `[setUserDisabled] setUserDisabled(uid = "${uid}", disabled = ${disabled})`,
    );
  }

  try {
    await db.transaction().execute(async (trx) => {
      const updateResult = await trx
        .updateTable("users")
        .set(
          disabled
            ? { disabled, tokens_valid_after: DISABLED_USER_TOKENS_VALID_AFTER }
            : { disabled },
        )
        .where("uid", "=", uid)
        .executeTakeFirst();

      if (!updateResult || typeof updateResult !== "object") {
        throw new Error("Expected 'updateResult' to be an object!");
      }
      const numRowsUpdated: number = Number(updateResult.numUpdatedRows);
      if (numRowsUpdated === 0) {
        throw new UserNotFoundError(uid);
      }
      if (numRowsUpdated !== 1) {
        throw new Error(
          `Expected exactly one row to have been modified by setUserDisabled, but '${numRowsUpdated}' rows were updated!`,
        );
      }

      if (disabled) {
        const account = await trx
          .selectFrom("users")
          .select("service_account_app_id")
          .where("uid", "=", uid)
          .executeTakeFirst();
        if (account?.service_account_app_id) {
          await revokeDelegatedTokensIssuedToClientApp(
            trx,
            account.service_account_app_id,
          );
        }
      } else {
        // Unpin the watermark to the re-enable second: the first second
        // whose tokens are valid, so a token minted right after the
        // re-enable, in the same second, is valid. Unlike a revocation, this
        // second is not taken: the pinned watermark revoked everything
        // minted up to now, and a disabled account mints nothing (only a
        // request racing the disable could, in the disable's own second).
        await trx
          .updateTable("users")
          .set({ tokens_valid_after: Math.floor(Date.now() / 1000) })
          .where("uid", "=", uid)
          .where("tokens_valid_after", ">=", DISABLED_USER_TOKENS_VALID_AFTER)
          .executeTakeFirst();
      }
    });
  } catch (e: unknown) {
    if (e instanceof UserNotFoundError) {
      throw e;
    }
    console.error(
      `Failed to set disabled=${disabled} for user '${uid}': `,
      e,
    );
    throw new Error(
      `Failed to set disabled=${disabled} for user '${uid}'!`,
    );
  }

  if (debug) {
    console.log(
      `[setUserDisabled] setUserDisabled(uid = "${uid}", disabled = ${disabled}) = Success!`,
    );
  }
}

export default setUserDisabled;
