import "server-only";
import {
  type InviteCodeRecord,
  inviteCodeRecordSchema,
} from "@schemavaults/auth-common";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

/**
 * Selects INVITE_CODES rows together with their revocation
 * (INVITE_CODE_REVOCATIONS, migration 00060), whose columns are NULL for a
 * code that was not revoked. Callers add their `where` clauses on
 * `invite_codes` columns and parse each row with
 * {@link parseInviteCodeRecordRow}.
 */
export function selectInviteCodeRecordRows(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
) {
  return db
    .selectFrom("invite_codes")
    .leftJoin(
      "invite_code_revocations",
      "invite_code_revocations.invite_code",
      "invite_codes.invite_code",
    )
    .select([
      "invite_codes.invite_code",
      "invite_codes.created_at",
      "invite_codes.max_uses",
      "invite_codes.description",
      "invite_codes.created_by",
      "invite_code_revocations.revoked_at",
      "invite_code_revocations.revoked_by",
    ]);
}

/** A row of {@link selectInviteCodeRecordRows}, as the database driver returns it. */
export interface InviteCodeRecordRow {
  invite_code: string;
  /** BIGINT: the driver may return it as a decimal string. */
  created_at: number | string;
  /** BIGINT: the driver may return it as a decimal string. */
  max_uses: number | string;
  description?: string | null;
  created_by?: string | null;
  revoked_at: number | string | null;
  revoked_by: string | null;
}

function toNumber(value: number | string): number {
  return typeof value === "string" ? Number.parseInt(value, 10) : value;
}

/**
 * Converts a row of {@link selectInviteCodeRecordRows} into an
 * `InviteCodeRecord`: BIGINT columns become numbers, and optional columns
 * that are NULL or empty are left out.
 *
 * @throws when the row is not a valid invite code record.
 */
export function parseInviteCodeRecordRow(
  row: InviteCodeRecordRow,
): InviteCodeRecord {
  const candidate: Record<string, unknown> = {
    invite_code: row.invite_code,
    created_at: toNumber(row.created_at),
    max_uses: toNumber(row.max_uses),
  };
  if (typeof row.description === "string" && row.description.length > 0) {
    candidate.description = row.description;
  }
  if (typeof row.created_by === "string" && row.created_by.length > 0) {
    candidate.created_by = row.created_by;
  }
  if (row.revoked_at !== null && row.revoked_at !== undefined) {
    candidate.revoked_at = toNumber(row.revoked_at);
  }
  if (typeof row.revoked_by === "string" && row.revoked_by.length > 0) {
    candidate.revoked_by = row.revoked_by;
  }

  const parsed = inviteCodeRecordSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error(
      `Invalid invite code record in the database: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}
