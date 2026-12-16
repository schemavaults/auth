import type { ColumnType, Generated, Insertable, Selectable } from "@schemavaults/dbh";
import type { RollupDimensions, RollupLog } from "@/lib/log-rollups/rollup-logs";

/** LOG_ROLLUP_DAYS (migration 00063): one row per (log, UTC day) rolled up. */
export interface LogRollupDaysTable {
  log: RollupLog;
  /** The UTC day, `YYYY-MM-DD`. */
  day: string;
  rolled_up_at: number;
  min_group_size: number;
  rows_read: number;
  synced_at: number | null;
  sync_attempts: Generated<number>;
  last_sync_error: string | null;
}

/** LOG_ROLLUPS (migration 00063): the anonymized counts of a (log, day). */
export interface LogRollupsTable {
  rollup_id: Generated<string>;
  log: RollupLog;
  day: string;
  /** Written as JSON text, read back parsed. */
  dimensions: ColumnType<RollupDimensions, string, never>;
  events: number;
  people: number | null;
}

export type LogRollupDayRow = Selectable<LogRollupDaysTable>;
export type NewLogRollupDayRow = Insertable<LogRollupDaysTable>;
export type LogRollupRow = Selectable<LogRollupsTable>;
export type NewLogRollupRow = Insertable<LogRollupsTable>;
