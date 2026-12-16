import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  READ_LOG_ROWS,
  getLastRolledUpDay,
  getOldestLogRowCreatedAt,
  insertRolledUpDay,
  type LogRowsCursor,
  type LogRowsPage,
} from "@/lib/auth-db/log-rollups";
import { RollupAccumulator } from "./aggregate-rollup";
import { ROW_DIMENSIONS, type RolledUpRow, type RollupInputs } from "./row-dimensions";
import {
  ROLLUP_LOG_NAMES,
  lastFinishedUtcDay,
  nextUtcDay,
  utcDay,
  utcDayStartMs,
  type RollupLog,
  type RollupRow,
} from "./rollup-logs";

/** Days rolled up per log in one run, so a long backlog is caught up over a few runs. */
export const MAX_DAYS_PER_LOG_PER_RUN = 90;

/** Log rows read per query. */
export const LOG_ROWS_PAGE_SIZE = 5000;

/** What a run did to one log. */
export interface LogRollUp {
  /** Days rolled up in this run. */
  days: number;
  /** Log rows counted in this run. */
  rows_read: number;
  /** First and last day rolled up in this run (null when none). */
  first_day: string | null;
  last_day: string | null;
  /** Whether finished days were left for the next run (the per-run cap). */
  more_pending: boolean;
}

export interface LogRollUpFailure {
  log: RollupLog;
  /** The day being rolled up, or null when the failure came before any day. */
  day: string | null;
  error: unknown;
}

export interface LogRollUpRun {
  min_group_size: number;
  logs: Readonly<Record<RollupLog, LogRollUp>>;
  /** The logs that stopped on an error; the other logs were still rolled up. */
  failures: readonly LogRollUpFailure[];
}

/** The queries the roll-up uses; tests replace them. */
export interface RollUpStore {
  getLastRolledUpDay: typeof getLastRolledUpDay;
  getOldestLogRowCreatedAt: typeof getOldestLogRowCreatedAt;
  insertRolledUpDay: typeof insertRolledUpDay;
  readLogRows: typeof READ_LOG_ROWS;
}

const DATABASE_STORE: RollUpStore = {
  getLastRolledUpDay,
  getOldestLogRowCreatedAt,
  insertRolledUpDay,
  readLogRows: READ_LOG_ROWS,
};

export interface RollUpLogsOptions {
  min_group_size: number;
  store?: RollUpStore;
  now_ms?: number;
  max_days_per_log?: number;
  page_size?: number;
}

/** Counts one (log, day): reads its rows page by page, keeping only the aggregate in memory. */
async function rollUpDay<L extends RollupLog>(
  db: Kysely<AuthDatabase>,
  store: RollUpStore,
  log: L,
  day: string,
  min_group_size: number,
  page_size: number,
): Promise<{ rows: RollupRow[]; rows_read: number }> {
  const start_ms: number = utcDayStartMs(day);
  const end_ms: number = utcDayStartMs(nextUtcDay(day));
  const accumulator = new RollupAccumulator(log);
  const read = store.readLogRows[log];
  const toRow = ROW_DIMENSIONS[log] as (row: RollupInputs[L]) => RolledUpRow;
  let after: LogRowsCursor | null = null;
  do {
    const page: LogRowsPage<L> = await read(db, { start_ms, end_ms, after, limit: page_size });
    for (const row of page.rows) accumulator.add(toRow(row as RollupInputs[L]));
    after = page.next;
  } while (after);
  return { rows: accumulator.finish(min_group_size), rows_read: accumulator.rowsRead };
}

/** The first day of a log still to roll up, or null when there is nothing to do. */
async function firstDayToRollUp(db: Kysely<AuthDatabase>, store: RollUpStore, log: RollupLog): Promise<string | null> {
  const [last_day, oldest_ms] = await Promise.all([
    store.getLastRolledUpDay(db, log),
    store.getOldestLogRowCreatedAt(db, log),
  ]);
  if (oldest_ms === null) return last_day === null ? null : nextUtcDay(last_day);
  const oldest_day: string = utcDay(oldest_ms);
  if (last_day === null) return oldest_day;
  const after_last: string = nextUtcDay(last_day);
  // Days between the last roll-up and the oldest row left have no rows any more.
  return after_last > oldest_day ? after_last : oldest_day;
}

/**
 * Rolls up, for each log, every finished UTC day not rolled up yet, oldest
 * first (at most `max_days_per_log` days a log per run), into anonymized
 * counts stored in LOG_ROLLUP_DAYS / LOG_ROLLUPS. A day is stored in one
 * transaction and never rolled up twice. A failure in one log (reported in
 * `failures`, not thrown) leaves the other logs rolled up. Never throws.
 */
export async function rollUpLogs(db: Kysely<AuthDatabase>, options: RollUpLogsOptions): Promise<LogRollUpRun> {
  const now_ms: number = options.now_ms ?? Date.now();
  const max_days: number = options.max_days_per_log ?? MAX_DAYS_PER_LOG_PER_RUN;
  const page_size: number = options.page_size ?? LOG_ROWS_PAGE_SIZE;
  const store: RollUpStore = options.store ?? DATABASE_STORE;
  const last_finished: string = lastFinishedUtcDay(now_ms);
  const logs = {} as Record<RollupLog, LogRollUp>;
  const failures: LogRollUpFailure[] = [];

  for (const log of ROLLUP_LOG_NAMES) {
    const result: LogRollUp = { days: 0, rows_read: 0, first_day: null, last_day: null, more_pending: false };
    logs[log] = result;
    let day: string | null = null;
    try {
      day = await firstDayToRollUp(db, store, log);
      while (day !== null && day <= last_finished) {
        if (result.days >= max_days) {
          result.more_pending = true;
          break;
        }
        const counted = await rollUpDay(db, store, log, day, options.min_group_size, page_size);
        const stored: boolean = await store.insertRolledUpDay(db, {
          log,
          day,
          rolled_up_at: now_ms,
          min_group_size: options.min_group_size,
          rows_read: counted.rows_read,
          rows: counted.rows,
        });
        if (stored) {
          result.days += 1;
          result.rows_read += counted.rows_read;
          result.first_day ??= day;
          result.last_day = day;
        }
        day = nextUtcDay(day);
      }
    } catch (error: unknown) {
      failures.push({ log, day, error });
    }
  }

  return { min_group_size: options.min_group_size, logs, failures };
}
