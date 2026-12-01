import "server-only";
import type { InviteCode, InviteCodeRecord } from "@schemavaults/auth-common";
import type { Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import isValidUuid from "@/lib/is-valid-uuid";
import countInviteCodeUsages from "./count-invite-code-usages";
import lockInviteCode from "./lock-invite-code";
import lookupInviteCode from "./lookup-invite-code";

export interface RevokeInviteCodeResult {
  /** The code with its revocation (the earlier one when it was already revoked). */
  invite_code: InviteCodeRecord;
  /** True when the code had been revoked before: nothing changed. */
  already_revoked: boolean;
  /**
   * Accounts that registered with the code. They keep their accounts, and no
   * registration can use the code any more, so this is its final count.
   */
  usage_count: number;
}

/**
 * Revokes an invite code: registration refuses it from now on. The code's
 * definition (`max_uses` included) is left as it was, and the accounts that
 * registered with it keep it, so they still count as its usages. Revoking a
 * revoked code changes nothing: the first revocation is kept.
 *
 * Takes the code's row lock like registrations do (see `lockInviteCode`), so
 * a registration with the code either committed before the revocation (and
 * is counted in `usage_count`) or is refused. Run it in a transaction.
 *
 * @returns null when no such invite code exists.
 */
export async function revokeInviteCode(
  trx: Transaction<AuthDatabase>,
  invite_code: InviteCode,
  revoked_by: string,
  debug: boolean = false,
): Promise<RevokeInviteCodeResult | null> {
  if (!isValidUuid(revoked_by)) {
    throw new TypeError(
      "Expected 'revoked_by' to be the uid of the revoking administrator!",
    );
  }

  if (!(await lockInviteCode(trx, invite_code))) {
    return null;
  }

  const inserted = await trx
    .insertInto("invite_code_revocations")
    .values({ invite_code, revoked_at: Date.now(), revoked_by })
    .onConflict((oc) => oc.column("invite_code").doNothing())
    .returning("invite_code")
    .executeTakeFirst();

  const revoked: InviteCodeRecord | null = await lookupInviteCode(
    trx,
    invite_code,
    debug,
  );
  if (!revoked) {
    throw new Error("The invite code disappeared while it was locked!");
  }
  const usage_count: number = await countInviteCodeUsages(
    trx,
    invite_code,
    debug,
  );

  if (debug) {
    console.log(
      `[revokeInviteCode] ${inserted ? "Revoked" : "Already revoked:"} invite code '${invite_code}' (${usage_count} usage(s))`,
    );
  }

  return {
    invite_code: revoked,
    already_revoked: inserted === undefined,
    usage_count,
  };
}

export default revokeInviteCode;
