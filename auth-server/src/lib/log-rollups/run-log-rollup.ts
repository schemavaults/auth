import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import captureServerException from "@/lib/captureServerException";
import { configuredAuthServerUrl } from "@/lib/csrf/configured-auth-server-url";
import { loadLogRollupSettings, type LogRollupSettings } from "./load-log-rollup-settings";
import { LOG_ROLLUP_SYNC_SECRET_ENV_VAR, deploymentHost } from "./rollup-document";
import { ROLLUP_LOGS, ROLLUP_LOG_NAMES, type RollupLog } from "./rollup-logs";
import { rollUpLogs, type LogRollUp, type LogRollUpRun } from "./roll-up-logs";
import { syncLogRollups, type LogRollupSync } from "./sync-log-rollups";

export interface LogRollupJobRun {
  /** False when the settings could not be read (nothing was done). */
  settings_read: boolean;
  settings: LogRollupSettings | null;
  /** Null when roll-ups are off (or the settings could not be read). */
  rollup: LogRollUpRun | null;
  /** Null when the push did not run (roll-ups off, `push: false`, or the settings unreadable). */
  sync: LogRollupSync | null;
  /** The logs whose roll-up failed. */
  failed_logs: readonly RollupLog[];
  /** Whether the push threw (could not read the database) or stopped on a failed push. */
  sync_failed: boolean;
}

export interface RunLogRollupInputs {
  db: Kysely<AuthDatabase>;
  /** The route the run belongs to, for the ERRORS table. */
  route: string;
  /** The administrator who triggered the run; absent for the cron job. */
  uid?: string;
  /** Whether to push to the sync URL after rolling up (the purge job does not). */
  push: boolean;
  now_ms?: number;
}

/**
 * The log roll-up job: reads the settings, rolls up the finished days of
 * each log when `log_rollups_enabled` is on, then (when `push`) pushes the
 * days not pushed yet to `log_rollup_sync_url`. Every failure is recorded
 * to the ERRORS table and reported in the result. Never throws.
 */
export async function runLogRollup({ db, route, uid, push, now_ms }: RunLogRollupInputs): Promise<LogRollupJobRun> {
  let settings: LogRollupSettings;
  try {
    settings = await loadLogRollupSettings(db);
  } catch (e: unknown) {
    await captureServerException(db, e, { op_name: "log_rollup.loadLogRollupSettings", route, uid });
    return { settings_read: false, settings: null, rollup: null, sync: null, failed_logs: [], sync_failed: false };
  }
  if (!settings.enabled) {
    return { settings_read: true, settings, rollup: null, sync: null, failed_logs: [], sync_failed: false };
  }

  const rollup: LogRollUpRun = await rollUpLogs(db, { min_group_size: settings.min_group_size, now_ms });
  for (const failure of rollup.failures) {
    await captureServerException(db, failure.error, {
      op_name: `log_rollup.${failure.log}`,
      route,
      uid,
      context: { table: ROLLUP_LOGS[failure.log].table, day: failure.day },
    });
  }
  const failed_logs: RollupLog[] = ROLLUP_LOG_NAMES.filter((log) => rollup.failures.some((f) => f.log === log));

  let sync: LogRollupSync | null = null;
  let sync_failed: boolean = false;
  if (push) {
    try {
      sync = await syncLogRollups(db, {
        sync_url: settings.sync_url,
        secret: process.env[LOG_ROLLUP_SYNC_SECRET_ENV_VAR],
        deployment: deploymentHost(configuredAuthServerUrl() ?? undefined),
        now_ms,
      });
      if (sync.failed) {
        sync_failed = true;
        // The error text is ours (an HTTP status or a fetch error), never the receiver's body.
        await captureServerException(db, new Error(`Log roll-up push failed: ${sync.failed.error}`), {
          op_name: "log_rollup.sync",
          route,
          uid,
          context: { log: sync.failed.log, day: sync.failed.day },
        });
      }
    } catch (e: unknown) {
      sync_failed = true;
      await captureServerException(db, e, { op_name: "log_rollup.sync", route, uid });
    }
  }
  return { settings_read: true, settings, rollup, sync, failed_logs, sync_failed };
}

const EMPTY_LOG_ROLL_UP: LogRollUp = { days: 0, rows_read: 0, first_day: null, last_day: null, more_pending: false };

/** The per-log summaries of a run (all zero when nothing was rolled up). */
export function logRollUpSummaries(run: LogRollupJobRun): Record<RollupLog, LogRollUp> {
  const logs = {} as Record<RollupLog, LogRollUp>;
  for (const log of ROLLUP_LOG_NAMES) logs[log] = run.rollup?.logs[log] ?? EMPTY_LOG_ROLL_UP;
  return logs;
}

/** One line describing a run, for the job's response and the server log. */
export function describeLogRollupRun(run: LogRollupJobRun): string {
  if (!run.settings_read) return "Could not read the log roll-up settings; nothing was rolled up.";
  if (!run.rollup) return "Log roll-ups are off (log_rollups_enabled); nothing was rolled up.";
  const logs = logRollUpSummaries(run);
  const parts: string[] = ROLLUP_LOG_NAMES.map((log) => {
    const summary: LogRollUp = logs[log];
    const name: string = ROLLUP_LOGS[log].table.toUpperCase();
    if (run.failed_logs.includes(log)) return `${name}: failed after ${summary.days} day(s)`;
    if (summary.days === 0) return `${name}: up to date`;
    const more: string = summary.more_pending ? ", more next run" : "";
    return `${name}: ${summary.days} day(s), ${summary.rows_read} row(s) counted (${summary.first_day} to ${summary.last_day}${more})`;
  });
  let sync: string = "";
  if (run.sync) {
    if (run.sync.skipped === "no_sync_url") sync = " Push off (no log_rollup_sync_url).";
    else if (run.sync.skipped === "invalid_sync_url") sync = " Push skipped: log_rollup_sync_url is not a usable https URL.";
    else if (run.sync.skipped === "missing_secret") sync = ` Push skipped: ${LOG_ROLLUP_SYNC_SECRET_ENV_VAR} is unset or too short.`;
    else if (run.sync.failed) sync = ` Pushed ${run.sync.pushed} day(s), then ${run.sync.failed.log} ${run.sync.failed.day} failed (${run.sync.failed.error}).`;
    else sync = ` Pushed ${run.sync.pushed} day(s)${run.sync.more_pending ? ", more next run" : ""}.`;
  } else if (run.sync_failed) {
    sync = " Push failed.";
  }
  return `Rolled up with a minimum group size of ${run.rollup.min_group_size}. ${parts.join("; ")}.${sync}`;
}
