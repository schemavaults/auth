/**
 * LOG_ROLLUP_DAYS and LOG_ROLLUPS (migration 00063): anonymized daily
 * counts of the logs, kept after the logs themselves are purged.
 */
export type {
  LogRollupDaysTable,
  LogRollupsTable,
  LogRollupDayRow,
  NewLogRollupDayRow,
  LogRollupRow,
  NewLogRollupRow,
} from "./log-rollups-table";
export {
  getLastRolledUpDay,
  insertRolledUpDay,
  listUnsyncedRollupDays,
  listRollupRowsForDay,
  markRollupDaySynced,
  recordRollupDaySyncFailure,
  listRollups,
  type RolledUpDay,
  type RollupDayWithRows,
} from "./log-rollup-queries";
export {
  READ_LOG_ROWS,
  getOldestLogRowCreatedAt,
  type LogRowsCursor,
  type LogRowsPage,
  type LogRowsWindow,
} from "./read-log-rows";
