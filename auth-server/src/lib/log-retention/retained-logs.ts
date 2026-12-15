/**
 * The logs the scheduled retention job (`/api/admin/logs/purge-expired`)
 * deletes old rows from, each with the server setting that says how many
 * days its rows are kept (0: kept until deleted otherwise). Client-safe.
 *
 * CLIENT_ERRORS has its own retention (`client_error_reports_retention_days`,
 * `/api/admin/client-errors/purge-expired`) and is not one of them.
 */
export const RETAINED_LOGS = {
  /** AUDIT_EVENTS: the user and organization audit logs. */
  audit_events: { table: "audit_events", setting: "audit_events_retention_days" },
  /** ERRORS: the server errors captured by captureServerException() (`/admin/errors`). */
  server_errors: { table: "errors", setting: "server_errors_retention_days" },
  /** USER_EMAIL_LOG: the e-mails sent to each user (`/admin/users/[uid]`). */
  user_email_log: { table: "user_email_log", setting: "user_email_log_retention_days" },
} as const;

export type RetainedLog = keyof typeof RETAINED_LOGS;

/** The logs in the order the job purges them. */
export const RETAINED_LOG_NAMES: readonly RetainedLog[] = ["audit_events", "server_errors", "user_email_log"];

/** Each log's retention period in days (0: retention is off for that log). */
export type LogRetentionDays = Readonly<Record<RetainedLog, number>>;

export const DAY_MS: number = 24 * 60 * 60 * 1000;

/**
 * The instant (Unix epoch ms) before which a log's rows are deleted, or
 * null when its retention is off (0, or not a positive number).
 */
export function retentionCutoffMs(retention_days: number, now_ms: number): number | null {
  if (!Number.isFinite(retention_days) || retention_days <= 0) return null;
  return now_ms - retention_days * DAY_MS;
}
