// 00061-address-bound-organization-invitations.ts
//
// An invitation used to name an account (`invitee_uid`, NOT NULL) however
// it was made, so inviting an e-mail address had to say whether an account
// holds it: in the response, and again in the organization's invitation
// list, where a row appeared only for registered addresses. Anyone can
// create an organization, so that told any signed-in user which addresses
// are registered.
//
// An invitation made out to an e-mail address now names the address:
//
//   invitee_email  the address as the inviter wrote it (trimmed, lowercased);
//                  NULL for an invitation made out to a user id
//   invitee_uid    NULL while such an invitation is pending; set, together
//                  with the status, by the account that accepts or declines
//                  it (the one holding the address as its verified e-mail)
//
// So the row exists whether or not an account does, and the list says no
// more than the inviter typed. Invitations made out to a user id keep
// `invitee_uid` and never get an `invitee_email`. Rows from before this
// migration do not say how they were made; they stay bound to their
// account and count as invitations by user id.

import type { Kysely } from "@schemavaults/dbh";
import { sql } from "@/sql";

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    ALTER TABLE ORGANIZATION_INVITATIONS
      ALTER COLUMN invitee_uid DROP NOT NULL;
  `.execute(db);

  await sql`
    ALTER TABLE ORGANIZATION_INVITATIONS
      ADD COLUMN IF NOT EXISTS invitee_email TEXT;
  `.execute(db);

  await sql`
    ALTER TABLE ORGANIZATION_INVITATIONS
      DROP CONSTRAINT IF EXISTS chk_organization_invitations_invitee;
  `.execute(db);

  // Every invitation names someone, and addresses are stored the way
  // accounts' are looked up (normalizeEmail): trimmed and lowercased.
  await sql`
    ALTER TABLE ORGANIZATION_INVITATIONS
      ADD CONSTRAINT chk_organization_invitations_invitee CHECK (
        (invitee_uid IS NOT NULL OR invitee_email IS NOT NULL)
        AND (invitee_email IS NULL OR invitee_email = LOWER(BTRIM(invitee_email)))
      );
  `.execute(db);

  // One pending invitation per organization and address, like the one per
  // organization and account of migration 00008.
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_organization_invitations_unique_pending_email
      ON ORGANIZATION_INVITATIONS (organization_id, invitee_email)
      WHERE status = 'pending' AND invitee_email IS NOT NULL;
  `.execute(db);

  // GET /api/me/invitations looks pending invitations up by the caller's address.
  await sql`
    CREATE INDEX IF NOT EXISTS idx_organization_invitations_pending_invitee_email
      ON ORGANIZATION_INVITATIONS (invitee_email)
      WHERE status = 'pending' AND invitee_email IS NOT NULL;
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_organization_invitations_pending_invitee_email;`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_organization_invitations_unique_pending_email;`.execute(db);

  await sql`
    ALTER TABLE ORGANIZATION_INVITATIONS
      DROP CONSTRAINT IF EXISTS chk_organization_invitations_invitee;
  `.execute(db);

  // Invitations nobody responded to name no account, which the old schema
  // cannot hold.
  await sql`DELETE FROM ORGANIZATION_INVITATIONS WHERE invitee_uid IS NULL;`.execute(db);

  await sql`
    ALTER TABLE ORGANIZATION_INVITATIONS
      DROP COLUMN IF EXISTS invitee_email;
  `.execute(db);

  await sql`
    ALTER TABLE ORGANIZATION_INVITATIONS
      ALTER COLUMN invitee_uid SET NOT NULL;
  `.execute(db);
}
