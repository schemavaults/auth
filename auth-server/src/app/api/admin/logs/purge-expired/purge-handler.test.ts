import { describe, expect, mock, test } from "bun:test";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

mock.module("server-only", () => ({}));

const { PURGE_EXPIRED_LOGS_ROUTE, purgeExpiredLogsHandler } = await import("./purge-handler");

const ADMIN_UID = "77777777-7777-4777-8777-777777777777";

/** The log roll-up the purge runs first is tested on its own; these tests skip it. */
const noRollUp = async (): Promise<null> => null;
const DAY_MS = 24 * 60 * 60 * 1000;

interface PurgeBody {
  success: boolean;
  message: string;
  data?: Record<string, { retention_days: number; deleted: number; cutoff: number | null }>;
}

/**
 * A database behind the handler: the server_settings reads of the
 * ServerSettingsRegistry (selectFrom → where → orderBy → selectAll → limit
 * → executeTakeFirst; a key missing from `settings` reads as its default),
 * the purge DELETEs (deleteFrom → where → executeTakeFirst) and the ERRORS
 * inserts of captureServerException (insertInto → values → execute).
 */
function fakeDb(
  opts: {
    settings?: Record<string, number>;
    deleted?: Record<string, number>;
    failingDeletes?: readonly string[];
    failingSettings?: boolean;
  } = {},
) {
  const deletes: string[] = [];
  const captured: Record<string, unknown>[] = [];
  const db = {
    selectFrom(table: string) {
      expect(table).toBe("server_settings");
      let key: unknown;
      const builder = {
        where(...args: unknown[]) {
          if (args[0] === "setting_key") key = args[2];
          return builder;
        },
        orderBy() {
          return builder;
        },
        selectAll() {
          return builder;
        },
        limit() {
          return builder;
        },
        async executeTakeFirst() {
          if (opts.failingSettings) throw new Error("settings unavailable");
          const value = opts.settings?.[key as string];
          return value === undefined ? undefined : { setting_key: key, setting_value: String(value), value_type: "number" };
        },
      };
      return builder;
    },
    deleteFrom(table: string) {
      deletes.push(table);
      const builder = {
        where() {
          return builder;
        },
        async executeTakeFirst() {
          if (opts.failingDeletes?.includes(table)) throw new Error(`delete from ${table} failed`);
          return { numDeletedRows: BigInt(opts.deleted?.[table] ?? 0) };
        },
      };
      return builder;
    },
    insertInto(table: string) {
      expect(table).toBe("errors");
      const builder = {
        values(row: Record<string, unknown>) {
          captured.push(row);
          return builder;
        },
        async execute() {
          return [];
        },
      };
      return builder;
    },
  };
  return { db: db as unknown as Kysely<AuthDatabase>, deletes, captured };
}

describe("purgeExpiredLogsHandler", () => {
  test("purges the three logs with the 180-day defaults and reports per-log counts and cutoffs", async () => {
    const { db, deletes, captured } = fakeDb({ deleted: { audit_events: 7, errors: 2, user_email_log: 1 } });
    const before = Date.now();
    const response = await purgeExpiredLogsHandler({ rollUpFirst: noRollUp, db });
    const body = (await response.json()) as PurgeBody;

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(deletes).toEqual(["audit_events", "errors", "user_email_log"]);
    expect(captured).toEqual([]);
    expect(Object.keys(body.data ?? {}).sort()).toEqual(["audit_events", "server_errors", "user_email_log"]);
    expect(body.data?.audit_events?.deleted).toBe(7);
    expect(body.data?.server_errors?.deleted).toBe(2);
    expect(body.data?.user_email_log?.deleted).toBe(1);
    for (const log of Object.values(body.data ?? {})) {
      expect(log.retention_days).toBe(180);
      expect(log.cutoff).toBeGreaterThanOrEqual(before - 180 * DAY_MS);
      expect(log.cutoff).toBeLessThanOrEqual(Date.now() - 180 * DAY_MS);
    }
    expect(body.message).toContain("Deleted 7 audit events");
  });

  test("reads each log's own setting, and skips a log whose retention is off", async () => {
    const { db, deletes } = fakeDb({
      settings: { audit_events_retention_days: 0, server_errors_retention_days: 30, user_email_log_retention_days: 0 },
    });
    const body = (await (await purgeExpiredLogsHandler({ rollUpFirst: noRollUp, db })).json()) as PurgeBody;

    expect(deletes).toEqual(["errors"]);
    expect(body.data?.audit_events).toEqual({ retention_days: 0, deleted: 0, cutoff: null });
    expect(body.data?.user_email_log).toEqual({ retention_days: 0, deleted: 0, cutoff: null });
    expect(body.data?.server_errors?.retention_days).toBe(30);
  });

  test("records a failed log to ERRORS and answers 500 after purging the others", async () => {
    const { db, deletes, captured } = fakeDb({ deleted: { audit_events: 3 }, failingDeletes: ["user_email_log"] });
    const response = await purgeExpiredLogsHandler({ rollUpFirst: noRollUp, db, uid: ADMIN_UID });
    const body = (await response.json()) as PurgeBody;

    expect(response.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.message).toStartWith("Failed to delete the expired rows of USER_EMAIL_LOG.");
    expect(deletes).toEqual(["audit_events", "errors", "user_email_log"]);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.op_name).toBe("purge_expired_logs_handler.user_email_log");
    expect(captured[0]?.route).toBe(PURGE_EXPIRED_LOGS_ROUTE);
    expect(captured[0]?.uid).toBe(ADMIN_UID);
  });

  test("records a settings failure and deletes nothing", async () => {
    const { db, deletes, captured } = fakeDb({ failingSettings: true });
    const response = await purgeExpiredLogsHandler({ rollUpFirst: noRollUp, db });

    expect(response.status).toBe(500);
    expect(deletes).toEqual([]);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.op_name).toBe("purge_expired_logs_handler.loadLogRetentionDays");
  });

  test("rolls up the logs before deleting anything, and still purges when the roll-up throws", async () => {
    const { db, deletes } = fakeDb();
    const order: string[] = [];
    const rollUpFirst = async (_db: unknown, uid: string | undefined) => {
      order.push(`roll-up:${uid}`);
      expect(deletes).toEqual([]);
      throw new Error("roll-up failed");
    };
    const response = await purgeExpiredLogsHandler({ db, uid: ADMIN_UID, rollUpFirst });

    expect(order).toEqual([`roll-up:${ADMIN_UID}`]);
    expect(response.status).toBe(200);
    expect(deletes).toEqual(["audit_events", "errors", "user_email_log"]);
  });
});
