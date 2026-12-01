import "server-only";
import type { InviteCode } from "@schemavaults/auth-common";
import type { Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

/**
 * Locks an invite code's INVITE_CODES row (`SELECT ... FOR UPDATE`) until the
 * transaction ends, and returns whether the code exists.
 *
 * Registrations with a code and its revocation take this lock before they
 * read the code's revocation and usage count, so they are serialized:
 * whichever comes second waits for the first to commit, and the reads that
 * follow see what it wrote (under READ COMMITTED each statement after the
 * lock reads a fresh snapshot). A registration waiting on a revocation is
 * refused, a registration that locked the code first counts as a usage from
 * before its revocation, and two registrations cannot both take a code's
 * last use.
 */
export async function lockInviteCode(
  trx: Transaction<AuthDatabase>,
  invite_code: InviteCode,
): Promise<boolean> {
  const locked = await trx
    .selectFrom("invite_codes")
    .select("invite_code")
    .where("invite_code", "=", invite_code)
    .forUpdate()
    .executeTakeFirst();
  return locked !== undefined;
}

export default lockInviteCode;
