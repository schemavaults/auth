import type { Insertable, Selectable } from "@schemavaults/dbh";

/**
 * INVITE_CODE_REVOCATIONS (migration 00060): one row per invite code a
 * platform administrator revoked. Registration refuses a code that has one;
 * the code's INVITE_CODES row is left as it was created.
 */
export interface InviteCodeRevocationsTable {
  invite_code: string;
  /** Unix epoch milliseconds (BIGINT, so it may come back as a string). */
  revoked_at: number | string;
  /** uid of the administrator; NULL once that account is deleted. */
  revoked_by: string | null;
}

export type InviteCodeRevocationRow = Selectable<InviteCodeRevocationsTable>;
export type NewInviteCodeRevocationRow = Insertable<InviteCodeRevocationsTable>;
