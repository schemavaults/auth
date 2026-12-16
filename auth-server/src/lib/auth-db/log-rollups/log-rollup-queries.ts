import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { RollupDimensions, RollupLog, RollupRow } from "@/lib/log-rollups/rollup-logs";
import type { LogRollupDayRow } from "./log-rollups-table";

type Db = Kysely<AuthDatabase> | Transaction<AuthDatabase>;

function toNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function toNullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : toNumber(value);
}

function parseDimensions(value: unknown): RollupDimensions {
  return (typeof value === "string" ? JSON.parse(value) : value) as RollupDimensions;
}

function toDayRow(row: LogRollupDayRow): LogRollupDayRow {
  return {
    ...row,
    rolled_up_at: toNumber(row.rolled_up_at),
    min_group_size: toNumber(row.min_group_size),
    rows_read: toNumber(row.rows_read),
    synced_at: toNullableNumber(row.synced_at),
    sync_attempts: toNumber(row.sync_attempts),
  };
}

/** The latest UTC day already rolled up for a log, or null when none is. */
export async function getLastRolledUpDay(db: Db, log: RollupLog): Promise<string | null> {
  const row = await db
    .selectFrom("log_rollup_days")
    .select((eb) => eb.fn.max("day").as("last_day"))
    .where("log", "=", log)
    .executeTakeFirst();
  const last: unknown = row?.last_day;
  return typeof last === "string" ? last : null;
}

export interface RolledUpDay {
  log: RollupLog;
  day: string;
  rolled_up_at: number;
  min_group_size: number;
  rows_read: number;
  rows: readonly RollupRow[];
}

/**
 * Stores the counts of one (log, day) in one transaction. A day that was
 * already rolled up is left as it was, so two runs at once cannot count
 * a day twice. Returns whether this call stored it.
 */
export async function insertRolledUpDay(db: Kysely<AuthDatabase>, day: RolledUpDay): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const inserted = await trx
      .insertInto("log_rollup_days")
      .values({
        log: day.log,
        day: day.day,
        rolled_up_at: day.rolled_up_at,
        min_group_size: day.min_group_size,
        rows_read: day.rows_read,
        synced_at: null,
        last_sync_error: null,
      })
      .onConflict((oc) => oc.columns(["log", "day"]).doNothing())
      .returning(["day"])
      .executeTakeFirst();
    if (!inserted) return false;
    if (day.rows.length > 0) {
      await trx
        .insertInto("log_rollups")
        .values(
          day.rows.map((row) => ({
            log: day.log,
            day: day.day,
            dimensions: JSON.stringify(row.dimensions),
            events: row.events,
            people: row.people,
          })),
        )
        .execute();
    }
    return true;
  });
}

/** Rolled-up days not yet pushed to the sync URL, oldest first. */
export async function listUnsyncedRollupDays(db: Db, limit: number): Promise<LogRollupDayRow[]> {
  const rows = await db
    .selectFrom("log_rollup_days")
    .selectAll()
    .where("synced_at", "is", null)
    .orderBy("day", "asc")
    .orderBy("log", "asc")
    .limit(limit)
    .execute();
  return rows.map(toDayRow);
}

/** The counts of one (log, day), largest first. */
export async function listRollupRowsForDay(db: Db, log: RollupLog, day: string): Promise<RollupRow[]> {
  const rows = await db
    .selectFrom("log_rollups")
    .select(["dimensions", "events", "people"])
    .where("log", "=", log)
    .where("day", "=", day)
    .orderBy("events", "desc")
    .orderBy("rollup_id", "asc")
    .execute();
  return rows.map((row) => ({
    dimensions: parseDimensions(row.dimensions),
    events: toNumber(row.events),
    people: toNullableNumber(row.people),
  }));
}

export async function markRollupDaySynced(db: Db, log: RollupLog, day: string, synced_at: number): Promise<void> {
  await db
    .updateTable("log_rollup_days")
    .set((eb) => ({ synced_at, last_sync_error: null, sync_attempts: eb("sync_attempts", "+", 1) }))
    .where("log", "=", log)
    .where("day", "=", day)
    .execute();
}

/** Longest sync error message kept. */
const MAX_SYNC_ERROR_LENGTH = 500;

export async function recordRollupDaySyncFailure(db: Db, log: RollupLog, day: string, error: string): Promise<void> {
  await db
    .updateTable("log_rollup_days")
    .set((eb) => ({
      last_sync_error: error.slice(0, MAX_SYNC_ERROR_LENGTH),
      sync_attempts: eb("sync_attempts", "+", 1),
    }))
    .where("log", "=", log)
    .where("day", "=", day)
    .execute();
}

export interface RollupDayWithRows extends LogRollupDayRow {
  rows: RollupRow[];
}

/** Rolled-up days between two UTC days (inclusive), oldest first, with their counts. */
export async function listRollups(
  db: Db,
  options: { from: string; to: string; log: RollupLog | null },
): Promise<RollupDayWithRows[]> {
  let daysQuery = db
    .selectFrom("log_rollup_days")
    .selectAll()
    .where("day", ">=", options.from)
    .where("day", "<=", options.to);
  let rowsQuery = db
    .selectFrom("log_rollups")
    .select(["log", "day", "dimensions", "events", "people"])
    .where("day", ">=", options.from)
    .where("day", "<=", options.to);
  if (options.log) {
    daysQuery = daysQuery.where("log", "=", options.log);
    rowsQuery = rowsQuery.where("log", "=", options.log);
  }
  const [days, rows] = await Promise.all([
    daysQuery.orderBy("day", "asc").orderBy("log", "asc").execute(),
    rowsQuery.orderBy("events", "desc").orderBy("rollup_id", "asc").execute(),
  ]);
  const byDay = new Map<string, RollupDayWithRows>();
  for (const day of days) byDay.set(`${day.log}|${day.day}`, { ...toDayRow(day), rows: [] });
  for (const row of rows) {
    byDay.get(`${row.log}|${row.day}`)?.rows.push({
      dimensions: parseDimensions(row.dimensions),
      events: toNumber(row.events),
      people: toNullableNumber(row.people),
    });
  }
  return [...byDay.values()];
}
