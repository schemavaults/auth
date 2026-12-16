/**
 * The logs the daily roll-up job (`/api/admin/logs/roll-up`) turns into
 * anonymized daily counts (LOG_ROLLUPS), with the dimensions each log's
 * counts are broken down by. Client-safe: no database or server code.
 *
 * A log's `primary` dimensions are the ones kept when a group is too small
 * to show (see ./aggregate-rollup.ts); its `secondary` dimensions are the
 * ones replaced by {@link SUPPRESSED} first.
 */
export const ROLLUP_LOGS = {
  /** AUDIT_EVENTS: the user and organization audit logs. */
  audit_events: {
    table: "audit_events",
    primary: ["event_type", "reason"],
    secondary: ["client_app_id", "in_organization", "browser", "os", "device"],
  },
  /** ERRORS: the captured server errors (`/admin/errors`). */
  server_errors: {
    table: "errors",
    primary: ["name", "op_name"],
    secondary: ["route"],
  },
  /** USER_EMAIL_LOG: the e-mails sent to each user. */
  user_email_log: {
    table: "user_email_log",
    primary: ["email_type", "status"],
    secondary: ["source", "provider"],
  },
  /** CLIENT_ERRORS: the errors client applications reported. */
  client_errors: {
    table: "client_errors",
    primary: ["client_app_id", "name"],
    secondary: ["operation", "sdk_name", "sdk_version", "app_env", "browser", "os"],
  },
} as const;

export type RollupLog = keyof typeof ROLLUP_LOGS;

/** The logs in the order the job rolls them up. */
export const ROLLUP_LOG_NAMES: readonly RollupLog[] = ["audit_events", "server_errors", "user_email_log", "client_errors"];

export function isRollupLog(value: unknown): value is RollupLog {
  return typeof value === "string" && (ROLLUP_LOG_NAMES as readonly string[]).includes(value);
}

/** A dimension's value: a short label, a yes / no, or null (nothing to report, e.g. no client app). */
export type RollupDimensionValue = string | boolean | null;

/** The value of a dimension folded away because its group was too small to show. */
export const SUPPRESSED = "*" as const;

export type RollupDimensions = Readonly<Record<string, RollupDimensionValue>>;

/** Every dimension of a log, primary first, in a fixed order. */
export function rollupDimensionNames(log: RollupLog): readonly string[] {
  return [...ROLLUP_LOGS[log].primary, ...ROLLUP_LOGS[log].secondary];
}

/** One stored count: a day's events of one log sharing these dimensions. */
export interface RollupRow {
  dimensions: RollupDimensions;
  /** Log rows counted. */
  events: number;
  /**
   * Distinct people those rows involved: 0 when they involved nobody (a
   * server error with no signed-in user), null when fewer than the minimum
   * group size (only ever on the day's fully suppressed remainder row).
   */
  people: number | null;
}

export const DAY_MS: number = 24 * 60 * 60 * 1000;

/** The UTC day (`YYYY-MM-DD`) an instant (Unix epoch ms) falls on. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isUtcDay(value: unknown): value is string {
  return typeof value === "string" && DAY_PATTERN.test(value) && utcDay(Date.parse(`${value}T00:00:00.000Z`)) === value;
}

/** Start of a UTC day (Unix epoch ms). */
export function utcDayStartMs(day: string): number {
  if (!isUtcDay(day)) throw new RangeError(`Not a UTC day (YYYY-MM-DD): ${day}`);
  return Date.parse(`${day}T00:00:00.000Z`);
}

/** The UTC day after `day`. */
export function nextUtcDay(day: string): string {
  return utcDay(utcDayStartMs(day) + DAY_MS);
}

/** The last UTC day that has ended at `now_ms` (yesterday, in UTC). */
export function lastFinishedUtcDay(now_ms: number): string {
  return utcDay(utcDayStartMs(utcDay(now_ms)) - DAY_MS);
}
