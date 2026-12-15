import "server-only";

import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { deleteUser, type DeleteUserResult } from "@/lib/auth-db/users/delete-user";
import { loadAccountDeletionSnapshot } from "./load-account-deletion-snapshot";
import {
  evaluateAccountDeletion,
  getAccountDeletionRefusal,
  type AccountDeletionRefusal,
} from "./policy";

/** The account may not be deleted yet; `refusal` says why (409). */
export class AccountDeletionRefusedError extends Error {
  public readonly refusal: AccountDeletionRefusal;

  public constructor(refusal: AccountDeletionRefusal) {
    super(refusal.message);
    this.name = "AccountDeletionRefusedError";
    this.refusal = refusal;
  }
}

/**
 * Deletes the signed-in user's own account, after its owner re-authenticated
 * (the caller's job), in one transaction: the refusal rules
 * (`getAccountDeletionRefusal()`) are checked on locked rows
 * (`loadAccountDeletionSnapshot({ lock: true })`), then `deleteUser()` runs
 * in the same transaction, so nothing the rules read can change in between.
 *
 * `deleteUser()` is the same hard delete platform administrators use:
 * every per-user row goes, organizations where the user was the only
 * member go with it, and only the uid is kept (tombstoned in
 * DELETED_USER_UIDS) so it is never reassigned.
 *
 * @throws {AccountDeletionRefusedError} when a refusal rule applies (nothing is deleted).
 * @throws {UserNotFoundError} when the account no longer exists.
 */
export async function deleteOwnAccount(
  db: Kysely<AuthDatabase>,
  uid: string,
  debug: boolean = false,
): Promise<DeleteUserResult> {
  return await db.transaction().execute(async (trx) => {
    const snapshot = await loadAccountDeletionSnapshot(trx, uid, { lock: true });
    const refusal = getAccountDeletionRefusal(evaluateAccountDeletion(snapshot));
    if (refusal) {
      throw new AccountDeletionRefusedError(refusal);
    }
    // Joins this transaction (deleteUser does not open a nested one).
    return await deleteUser(trx, uid, debug);
  });
}

export default deleteOwnAccount;
