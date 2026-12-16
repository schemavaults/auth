import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import { NextResponse } from "next/server";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  describeLogRollupRun,
  logRollUpSummaries,
  runLogRollup,
  type LogRollupJobRun,
} from "@/lib/log-rollups/run-log-rollup";
import { ROLLUP_LOGS } from "@/lib/log-rollups/rollup-logs";

export const ROLL_UP_LOGS_ROUTE = "/api/admin/logs/roll-up";

export interface RollUpLogsInputs {
  db: Kysely<AuthDatabase>;
  /** The administrator who triggered the run; absent for the cron job. */
  uid?: string;
  /** The job itself; tests replace it. */
  run?: typeof runLogRollup;
}

/**
 * The daily log roll-up: counts each finished day of the logs into
 * anonymized rollups and pushes them to the sync URL when one is set.
 * Shared by the scheduled job's GET (cron secret) and the administrators'
 * POST (session). Answers 500 when the settings cannot be read, a log
 * cannot be rolled up (after the others were) or the push fails.
 */
export async function rollUpLogsHandler({ db, uid, run = runLogRollup }: RollUpLogsInputs): Promise<Response> {
  const result: LogRollupJobRun = await run({ db, route: ROLL_UP_LOGS_ROUTE, uid, push: true });
  const message: string = describeLogRollupRun(result);
  console.log(`[${ROLL_UP_LOGS_ROUTE}] ${message}`);

  if (!result.settings_read) {
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
  if (result.failed_logs.length > 0) {
    const names: string = result.failed_logs.map((log) => ROLLUP_LOGS[log].table.toUpperCase()).join(", ");
    return NextResponse.json({ success: false, message: `Failed to roll up ${names}. ${message}` }, { status: 500 });
  }
  if (result.sync_failed) {
    return NextResponse.json({ success: false, message: `Failed to push the log rollups. ${message}` }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    message,
    data: {
      enabled: result.settings?.enabled ?? false,
      min_group_size: result.rollup?.min_group_size ?? result.settings?.min_group_size ?? 0,
      logs: logRollUpSummaries(result),
      sync: result.sync ?? { skipped: null, pushed: 0, failed: null, more_pending: false },
    },
  });
}
