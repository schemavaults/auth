import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import { NextResponse } from "next/server";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import captureServerException from "@/lib/captureServerException";
import { describeExpiredLogsPurge } from "@/lib/log-retention/describe-expired-logs-purge";
import { loadLogRetentionDays } from "@/lib/log-retention/load-log-retention-days";
import { purgeExpiredLogs } from "@/lib/log-retention/purge-expired-logs";
import { RETAINED_LOGS, RETAINED_LOG_NAMES, type LogRetentionDays, type RetainedLog } from "@/lib/log-retention/retained-logs";

export const PURGE_EXPIRED_LOGS_ROUTE = "/api/admin/logs/purge-expired";

export interface PurgeExpiredLogsInputs {
  db: Kysely<AuthDatabase>;
  /** The administrator who triggered the run; absent for the cron job. */
  uid?: string;
}

/**
 * Applies the retention periods of the audit logs (AUDIT_EVENTS), the
 * captured server errors (ERRORS) and the e-mail log (USER_EMAIL_LOG):
 * deletes the rows older than `audit_events_retention_days`,
 * `server_errors_retention_days` and `user_email_log_retention_days`.
 * Shared by the scheduled job's GET (cron secret) and the administrators'
 * POST (session), so both answer with the same body. A log whose delete
 * fails is recorded to the ERRORS table and the run answers 500, after the
 * other logs were purged.
 */
export async function purgeExpiredLogsHandler({ db, uid }: PurgeExpiredLogsInputs): Promise<Response> {
  let retention: LogRetentionDays;
  try {
    retention = await loadLogRetentionDays(db);
  } catch (e: unknown) {
    await captureServerException(db, e, {
      op_name: "purge_expired_logs_handler.loadLogRetentionDays",
      route: PURGE_EXPIRED_LOGS_ROUTE,
      uid,
    });
    return NextResponse.json(
      { success: false, message: "Failed to read the log retention settings; nothing was deleted" },
      { status: 500 },
    );
  }

  const purge = await purgeExpiredLogs(db, retention);
  const failed = new Set<RetainedLog>(purge.failures.map((failure) => failure.log));
  for (const failure of purge.failures) {
    await captureServerException(db, failure.error, {
      op_name: `purge_expired_logs_handler.${failure.log}`,
      route: PURGE_EXPIRED_LOGS_ROUTE,
      uid,
      context: { table: RETAINED_LOGS[failure.log].table, cutoff_ms: failure.cutoff_ms },
    });
  }

  const message: string = describeExpiredLogsPurge({
    audit_events: { ...purge.logs.audit_events, failed: failed.has("audit_events") },
    server_errors: { ...purge.logs.server_errors, failed: failed.has("server_errors") },
    user_email_log: { ...purge.logs.user_email_log, failed: failed.has("user_email_log") },
  });
  console.log(`[${PURGE_EXPIRED_LOGS_ROUTE}] ${message}`);

  if (failed.size > 0) {
    const names: string = RETAINED_LOG_NAMES.filter((log) => failed.has(log))
      .map((log) => RETAINED_LOGS[log].table.toUpperCase())
      .join(", ");
    return NextResponse.json(
      { success: false, message: `Failed to delete the expired rows of ${names}. ${message}` },
      { status: 500 },
    );
  }

  const summary = (log: RetainedLog) => ({
    retention_days: purge.logs[log].retention_days,
    deleted: purge.logs[log].deleted,
    cutoff: purge.logs[log].cutoff_ms,
  });
  return NextResponse.json({
    success: true,
    message,
    data: {
      audit_events: summary("audit_events"),
      server_errors: summary("server_errors"),
      user_email_log: summary("user_email_log"),
    },
  });
}
