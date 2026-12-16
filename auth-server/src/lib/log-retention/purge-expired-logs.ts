import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { deleteAuditEventsBefore } from "@/lib/auth-db/audit-events";
import { deleteErrorsBefore } from "@/lib/auth-db/errors";
import { deleteUserEmailLogEntriesBefore } from "@/lib/auth-db/user-email-log";
import {
  RETAINED_LOG_NAMES,
  retentionCutoffMs,
  type LogRetentionDays,
  type RetainedLog,
} from "./retained-logs";

type Db = Kysely<AuthDatabase> | Transaction<AuthDatabase>;

const DELETE_ROWS_BEFORE: Readonly<Record<RetainedLog, (db: Db, before_ms: number) => Promise<number>>> = {
  audit_events: deleteAuditEventsBefore,
  server_errors: deleteErrorsBefore,
  user_email_log: deleteUserEmailLogEntriesBefore,
};

/** What a run did to one log. */
export interface LogPurge {
  /** The log's retention setting (0: retention is off and nothing is deleted). */
  retention_days: number;
  /** Rows deleted (0 when retention is off or the delete failed). */
  deleted: number;
  /** Rows created before this instant (Unix epoch ms) were deleted; null when retention is off. */
  cutoff_ms: number | null;
}

export interface LogPurgeFailure {
  log: RetainedLog;
  cutoff_ms: number;
  error: unknown;
}

export interface ExpiredLogsPurge {
  logs: Readonly<Record<RetainedLog, LogPurge>>;
  /** The logs whose delete threw; the other logs were still purged. */
  failures: readonly LogPurgeFailure[];
}

/**
 * Deletes, from each log whose retention is on, the rows created more than
 * its retention period before `now_ms`. The logs are purged one after the
 * other, each in its own statement, so a failure in one (reported in
 * `failures`, not thrown) leaves the others purged. Never throws.
 */
export async function purgeExpiredLogs(
  db: Db,
  retention: LogRetentionDays,
  now_ms: number = Date.now(),
): Promise<ExpiredLogsPurge> {
  const logs = {} as Record<RetainedLog, LogPurge>;
  const failures: LogPurgeFailure[] = [];
  for (const log of RETAINED_LOG_NAMES) {
    const retention_days: number = retention[log];
    const cutoff_ms: number | null = retentionCutoffMs(retention_days, now_ms);
    let deleted: number = 0;
    if (cutoff_ms !== null) {
      try {
        deleted = await DELETE_ROWS_BEFORE[log](db, cutoff_ms);
      } catch (error: unknown) {
        failures.push({ log, cutoff_ms, error });
      }
    }
    logs[log] = { retention_days, deleted, cutoff_ms };
  }
  return { logs, failures };
}

export default purgeExpiredLogs;
