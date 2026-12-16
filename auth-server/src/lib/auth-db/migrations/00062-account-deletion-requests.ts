// 00062-account-deletion-requests.ts
//
// Users can schedule the deletion of their own account
// (`POST /api/me/account-deletion`). Nothing is deleted at once: a grace
// period starts, during which the account stays usable and the deletion can
// be cancelled, signed in (`DELETE /api/me/account-deletion`) or with the
// single-use link of the `account-deletion-scheduled` e-mail
// (`POST /api/auth/account-deletion/cancel`). The daily scheduled job
// (`/api/admin/account-deletions/process-due`) deletes the accounts whose
// grace period ended (lib/account-deletion/).
//
// ACCOUNT_DELETION_REQUESTS holds one row per pending request. A row *is*
// a pending request: cancelling deletes it, and deleting the account
// cascades it away.
//
// - request_id UUID: identifies the request (audit log details, e-mail).
// - uid UUID NOT NULL UNIQUE: the account; one pending request per account.
// - requested_at BIGINT NOT NULL: Unix epoch milliseconds.
// - scheduled_for BIGINT NOT NULL: Unix epoch milliseconds, the end of the
//   grace period. No CHECK ties it to requested_at: the test environment
//   moves it into the past.
// - grace_period_days INTEGER NOT NULL: the `account_deletion_grace_period_days`
//   server setting when the request was made (a snapshot: changing the
//   setting does not move pending requests).
// - cancel_token_hash TEXT NOT NULL UNIQUE: SHA-256 hex digest of the
//   e-mailed cancellation token. The token itself is never stored; a retried
//   e-mail rotates it.
// - notification_sent_at BIGINT: when the mail server accepted the e-mail;
//   NULL until it did (the job retries it).
//
// USER_EMAIL_LOG also records the `account-deletion-scheduled` e-mail:
// chk_user_email_log_email_type gains 'account_deletion_scheduled'.

import type { Kysely } from "@schemavaults/dbh";
import { sql } from "@/sql";

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS ACCOUNT_DELETION_REQUESTS (
      request_id UUID PRIMARY KEY,
      uid UUID NOT NULL UNIQUE,
      requested_at BIGINT NOT NULL CHECK (requested_at > 0),
      scheduled_for BIGINT NOT NULL CHECK (scheduled_for > 0),
      grace_period_days INTEGER NOT NULL CHECK (grace_period_days > 0),
      cancel_token_hash TEXT NOT NULL UNIQUE,
      notification_sent_at BIGINT,
      CONSTRAINT fk_account_deletion_request_uid
        FOREIGN KEY (uid) REFERENCES USERS(uid) ON DELETE CASCADE
    );
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS account_deletion_requests_scheduled_for_idx
      ON ACCOUNT_DELETION_REQUESTS (scheduled_for);
  `.execute(db);

  await sql`
    ALTER TABLE USER_EMAIL_LOG
      DROP CONSTRAINT IF EXISTS chk_user_email_log_email_type;
  `.execute(db);
  await sql`
    ALTER TABLE USER_EMAIL_LOG
      ADD CONSTRAINT chk_user_email_log_email_type
      CHECK (email_type IN (
        'email_verification',
        'password_reset',
        'mfa_enabled_alert',
        'mfa_removed_alert',
        'mfa_admin_reset_alert',
        'mfa_recovery_codes_regenerated_alert',
        'account_deletion_scheduled'
      ));
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  // The narrower constraint (migration 00049) cannot hold the account
  // deletion e-mail rows: they go.
  await sql`
    DELETE FROM USER_EMAIL_LOG
    WHERE email_type = 'account_deletion_scheduled';
  `.execute(db);
  await sql`
    ALTER TABLE USER_EMAIL_LOG
      DROP CONSTRAINT IF EXISTS chk_user_email_log_email_type;
  `.execute(db);
  await sql`
    ALTER TABLE USER_EMAIL_LOG
      ADD CONSTRAINT chk_user_email_log_email_type
      CHECK (email_type IN (
        'email_verification',
        'password_reset',
        'mfa_enabled_alert',
        'mfa_removed_alert',
        'mfa_admin_reset_alert',
        'mfa_recovery_codes_regenerated_alert'
      ));
  `.execute(db);

  // Dropping the table cancels every pending deletion.
  await sql`DROP TABLE IF EXISTS ACCOUNT_DELETION_REQUESTS;`.execute(db);
}
