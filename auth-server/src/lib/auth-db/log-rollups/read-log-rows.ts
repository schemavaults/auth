import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { RollupInputs } from "@/lib/log-rollups/row-dimensions";
import type { RollupLog } from "@/lib/log-rollups/rollup-logs";

type Db = Kysely<AuthDatabase> | Transaction<AuthDatabase>;

/** Where the previous page of a day's rows ended (keyset pagination). */
export interface LogRowsCursor {
  created_at: number;
  id: string;
}

export interface LogRowsPage<L extends RollupLog> {
  rows: RollupInputs[L][];
  /** Where the next page starts; null after the last page. */
  next: LogRowsCursor | null;
}

/** The time window of one day: rows with `start_ms <= created_at < end_ms`. */
export interface LogRowsWindow {
  start_ms: number;
  end_ms: number;
  after: LogRowsCursor | null;
  limit: number;
}

function toNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function page<L extends RollupLog, R extends { created_at: unknown; id: string }>(
  rows: R[],
  limit: number,
  toInput: (row: R) => RollupInputs[L],
): LogRowsPage<L> {
  const last: R | undefined = rows[rows.length - 1];
  return {
    rows: rows.map(toInput),
    next: rows.length === limit && last ? { created_at: toNumber(last.created_at), id: last.id } : null,
  };
}

/**
 * One page of AUDIT_EVENTS rows of a day, oldest first, with only the
 * columns the rollup reads (no e-mail snapshots).
 */
async function readAuditEvents(db: Db, w: LogRowsWindow): Promise<LogRowsPage<"audit_events">> {
  let query = db
    .selectFrom("audit_events")
    .select([
      "audit_event_id as id",
      "created_at",
      "event_type",
      "actor_uid",
      "subject_uid",
      "organization_id",
      "client_app_id",
      "ip_address",
      "user_agent",
      "details",
    ])
    .where("created_at", ">=", w.start_ms)
    .where("created_at", "<", w.end_ms);
  if (w.after) {
    const after = w.after;
    query = query.where((eb) =>
      eb.or([
        eb("created_at", ">", after.created_at),
        eb.and([eb("created_at", "=", after.created_at), eb("audit_event_id", ">", after.id)]),
      ]),
    );
  }
  const rows = await query.orderBy("created_at", "asc").orderBy("audit_event_id", "asc").limit(w.limit).execute();
  return page(rows, w.limit, (row) => ({
    audit_event_id: row.id,
    event_type: row.event_type,
    actor_uid: row.actor_uid,
    subject_uid: row.subject_uid,
    organization_id: row.organization_id,
    client_app_id: row.client_app_id,
    ip_address: row.ip_address,
    user_agent: row.user_agent,
    details: row.details,
  }));
}

async function readServerErrors(db: Db, w: LogRowsWindow): Promise<LogRowsPage<"server_errors">> {
  let query = db
    .selectFrom("errors")
    .select(["error_id as id", "created_at", "name", "op_name", "route", "uid"])
    .where("created_at", ">=", w.start_ms)
    .where("created_at", "<", w.end_ms);
  if (w.after) {
    const after = w.after;
    query = query.where((eb) =>
      eb.or([
        eb("created_at", ">", after.created_at),
        eb.and([eb("created_at", "=", after.created_at), eb("error_id", ">", after.id)]),
      ]),
    );
  }
  const rows = await query.orderBy("created_at", "asc").orderBy("error_id", "asc").limit(w.limit).execute();
  return page(rows, w.limit, (row) => ({ name: row.name, op_name: row.op_name, route: row.route, uid: row.uid }));
}

async function readUserEmailLog(db: Db, w: LogRowsWindow): Promise<LogRowsPage<"user_email_log">> {
  let query = db
    .selectFrom("user_email_log")
    .select(["email_log_id as id", "created_at", "uid", "email_type", "source", "status", "recipient"])
    .where("created_at", ">=", w.start_ms)
    .where("created_at", "<", w.end_ms);
  if (w.after) {
    const after = w.after;
    query = query.where((eb) =>
      eb.or([
        eb("created_at", ">", after.created_at),
        eb.and([eb("created_at", "=", after.created_at), eb("email_log_id", ">", after.id)]),
      ]),
    );
  }
  const rows = await query.orderBy("created_at", "asc").orderBy("email_log_id", "asc").limit(w.limit).execute();
  return page(rows, w.limit, (row) => ({
    uid: row.uid,
    email_type: row.email_type,
    source: row.source,
    status: row.status,
    recipient: row.recipient,
  }));
}

async function readClientErrors(db: Db, w: LogRowsWindow): Promise<LogRowsPage<"client_errors">> {
  let query = db
    .selectFrom("client_errors")
    .select([
      "client_error_id as id",
      "created_at",
      "client_app_id",
      "name",
      "operation",
      "sdk_name",
      "sdk_version",
      "app_env",
      "user_agent",
      "reported_uid",
    ])
    .where("created_at", ">=", w.start_ms)
    .where("created_at", "<", w.end_ms);
  if (w.after) {
    const after = w.after;
    query = query.where((eb) =>
      eb.or([
        eb("created_at", ">", after.created_at),
        eb.and([eb("created_at", "=", after.created_at), eb("client_error_id", ">", after.id)]),
      ]),
    );
  }
  const rows = await query.orderBy("created_at", "asc").orderBy("client_error_id", "asc").limit(w.limit).execute();
  return page(rows, w.limit, (row) => ({
    client_app_id: row.client_app_id,
    name: row.name,
    operation: row.operation,
    sdk_name: row.sdk_name,
    sdk_version: row.sdk_version,
    app_env: row.app_env,
    user_agent: row.user_agent,
    reported_uid: row.reported_uid,
  }));
}

export const READ_LOG_ROWS: { readonly [L in RollupLog]: (db: Db, w: LogRowsWindow) => Promise<LogRowsPage<L>> } = {
  audit_events: readAuditEvents,
  server_errors: readServerErrors,
  user_email_log: readUserEmailLog,
  client_errors: readClientErrors,
};

/** When the oldest row still in a log was created (Unix epoch ms), or null for an empty log. */
export async function getOldestLogRowCreatedAt(db: Db, log: RollupLog): Promise<number | null> {
  const table = ({
    audit_events: "audit_events",
    server_errors: "errors",
    user_email_log: "user_email_log",
    client_errors: "client_errors",
  } as const)[log];
  // Every table has created_at (Unix epoch ms); one name keeps the query's types simple.
  const row = await db
    .selectFrom(table as "errors")
    .select((eb) => eb.fn.min("created_at").as("oldest"))
    .executeTakeFirst();
  const oldest: unknown = row?.oldest;
  return oldest === null || oldest === undefined ? null : toNumber(oldest);
}
