// 00063-log-rollups.ts
//
// Anonymized daily counts of the logs (lib/log-rollups/), kept after the
// logs themselves are deleted by their retention jobs. The daily scheduled
// job `/api/admin/logs/roll-up` (and the retention job
// `/api/admin/logs/purge-expired`, before it deletes) turns every finished
// UTC day of AUDIT_EVENTS, ERRORS, USER_EMAIL_LOG and CLIENT_ERRORS into
// counts that name nobody: no account id, e-mail or IP address,
// organization id, raw user agent, message or stack trace, and no count
// describing fewer than `log_rollup_min_group_size` people.
//
// LOG_ROLLUP_DAYS: one row per (log, day) rolled up, written in the same
// transaction as the day's counts, so a day is rolled up exactly once.
// - log TEXT: audit_events, server_errors, user_email_log, client_errors.
// - day TEXT: the UTC day, YYYY-MM-DD.
// - rolled_up_at BIGINT: Unix epoch milliseconds.
// - min_group_size INTEGER: the setting the day was rolled up with.
// - rows_read INTEGER: log rows counted (0 for a day with none).
// - synced_at BIGINT: when the sync URL (`log_rollup_sync_url`) accepted the
//   day; NULL until then (the job retries).
// - sync_attempts INTEGER, last_sync_error TEXT: the failed pushes (an HTTP
//   status or a short error name, never a response body).
//
// LOG_ROLLUPS: the counts. Deleted only with their day.
// - dimensions JSONB: the labels the rows share; "*" where a label was
//   folded away to reach the minimum group size.
// - events INTEGER: log rows counted. A day's events add up to rows_read.
// - people INTEGER: distinct people involved; 0 when nobody (a server error
//   with no signed-in user), NULL when under the minimum group size (only
//   the day's fully suppressed remainder).

import type { Kysely } from "@schemavaults/dbh";
import { sql } from "@/sql";

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS LOG_ROLLUP_DAYS (
      log TEXT NOT NULL CHECK (log IN ('audit_events', 'server_errors', 'user_email_log', 'client_errors')),
      day TEXT NOT NULL CHECK (day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
      rolled_up_at BIGINT NOT NULL CHECK (rolled_up_at > 0),
      min_group_size INTEGER NOT NULL CHECK (min_group_size >= 2),
      rows_read INTEGER NOT NULL CHECK (rows_read >= 0),
      synced_at BIGINT,
      sync_attempts INTEGER NOT NULL DEFAULT 0 CHECK (sync_attempts >= 0),
      last_sync_error TEXT,
      PRIMARY KEY (log, day)
    );
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS log_rollup_days_unsynced_idx
      ON LOG_ROLLUP_DAYS (day, log)
      WHERE synced_at IS NULL;
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS LOG_ROLLUPS (
      rollup_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      log TEXT NOT NULL,
      day TEXT NOT NULL,
      dimensions JSONB NOT NULL,
      events INTEGER NOT NULL CHECK (events > 0),
      people INTEGER CHECK (people IS NULL OR people = 0 OR people >= 2),
      CONSTRAINT fk_log_rollups_day
        FOREIGN KEY (log, day) REFERENCES LOG_ROLLUP_DAYS(log, day) ON DELETE CASCADE
    );
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS log_rollups_log_day_idx
      ON LOG_ROLLUPS (log, day);
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS log_rollups_day_idx
      ON LOG_ROLLUPS (day);
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS LOG_ROLLUPS;`.execute(db);
  await sql`DROP TABLE IF EXISTS LOG_ROLLUP_DAYS;`.execute(db);
}
