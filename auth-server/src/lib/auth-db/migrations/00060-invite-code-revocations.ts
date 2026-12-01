// 00060-invite-code-revocations.ts
//
// Platform administrators can revoke an invite code
// (`DELETE /api/admin/invite-codes/{invite_code}`): from then on registration
// refuses it. INVITE_CODE_REVOCATIONS holds one row per revoked code.
//
// A revocation is a row of its own rather than columns on INVITE_CODES:
//
// - The code itself stays as it was created. `max_uses` keeps its value (the
//   listing can still tell a revoked code from a used-up one), and the
//   accounts that registered with it keep USERS.invite_code, so they still
//   count as its usages.
// - The code already deployed reads INVITE_CODES rows with the strict
//   `inviteCodeDefinitionSchema` (`selectAll()`), which refuses unknown
//   columns: new columns there would break registration with any invite code
//   on a deployment that applies this migration before it serves the new code.
//
// - invite_code: the revoked code. Deleting the code deletes its revocation.
// - revoked_at BIGINT NOT NULL: Unix epoch milliseconds.
// - revoked_by UUID: the administrator who revoked it; SET NULL when that
//   account is deleted (like INVITE_CODES.created_by, migration 00031).
//
// The primary key keeps one revocation per code: revoking a revoked code
// changes nothing. There is no way back: a revoked code stays revoked.

import type { Kysely } from "@schemavaults/dbh";
import { sql } from "@/sql";

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS INVITE_CODE_REVOCATIONS (
      invite_code TEXT PRIMARY KEY,
      revoked_at BIGINT NOT NULL CHECK (revoked_at > 0),
      revoked_by UUID,
      CONSTRAINT fk_invite_code_revocation_invite_code
        FOREIGN KEY (invite_code) REFERENCES INVITE_CODES(invite_code) ON DELETE CASCADE,
      CONSTRAINT fk_invite_code_revocation_revoked_by
        FOREIGN KEY (revoked_by) REFERENCES USERS(uid) ON DELETE SET NULL
    );
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  // Dropping the table un-revokes every revoked code.
  await sql`DROP TABLE IF EXISTS INVITE_CODE_REVOCATIONS;`.execute(db);
}
