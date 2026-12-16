import { RETAINED_LOGS, RETAINED_LOG_NAMES, type RetainedLog } from "./retained-logs";

/** What a log's rows are called in the job's message. */
const ROW_NOUNS: Readonly<Record<RetainedLog, readonly [singular: string, plural: string]>> = {
  audit_events: ["audit event", "audit events"],
  server_errors: ["server error", "server errors"],
  user_email_log: ["e-mail log entry", "e-mail log entries"],
};

export interface DescribedLogPurge {
  retention_days: number;
  deleted: number;
  cutoff_ms: number | null;
  /** True when the log's delete failed. */
  failed?: boolean;
}

function describeLog(log: RetainedLog, purge: DescribedLogPurge): string {
  const [singular, plural] = ROW_NOUNS[log];
  if (purge.cutoff_ms === null) {
    return `${plural}: retention is off (${RETAINED_LOGS[log].setting} is 0), nothing deleted`;
  }
  const days: string = `${purge.retention_days} day${purge.retention_days === 1 ? "" : "s"}`;
  const before: string = new Date(purge.cutoff_ms).toISOString();
  if (purge.failed) return `${plural}: FAILED to delete those created before ${before} (retention: ${days})`;
  return `deleted ${purge.deleted} ${purge.deleted === 1 ? singular : plural} created before ${before} (retention: ${days})`;
}

/** One line saying what the retention job did to each log, for its response and the server log. */
export function describeExpiredLogsPurge(logs: Readonly<Record<RetainedLog, DescribedLogPurge>>): string {
  const parts: string[] = RETAINED_LOG_NAMES.map((log) => describeLog(log, logs[log]));
  const sentence: string = parts.join("; ");
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}

export default describeExpiredLogsPurge;
