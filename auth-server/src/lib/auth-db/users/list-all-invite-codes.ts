import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { InviteCodeRecord } from "@schemavaults/auth-common";
import {
  parseInviteCodeRecordRow,
  selectInviteCodeRecordRows,
} from "./invite-code-record-rows";

/**
 * Lists every invite code, each with its revocation (`revoked_at` /
 * `revoked_by`) when an administrator revoked it.
 */
export async function listAllInviteCodes(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  debug: boolean = false
): Promise<readonly InviteCodeRecord[]> {
  if (debug) {
    console.log("[listAllInviteCodes] listAllInviteCodes()");
  }

  try {
    const allInviteCodesRaw = await selectInviteCodeRecordRows(db).execute();
    const allInviteCodesParsed: readonly InviteCodeRecord[] =
      allInviteCodesRaw.map(parseInviteCodeRecordRow);

    if (debug) {
      console.log(
        `[listAllInviteCodes] listAllInviteCodes() = ${allInviteCodesParsed.length} invite codes`,
      );
    }

    return allInviteCodesParsed;
  } catch (e: unknown) {
    console.error(
      "Failed to load invite code definitions from database: ",
      e,
    );
    throw new Error("Failed to load invite code definitions from database!");
  }
}

export default listAllInviteCodes;
