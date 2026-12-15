import { describe, expect, mock, test } from "bun:test";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { DAY_MS } from "./retained-logs";

// The auth-db modules import the `server-only` marker, which throws
// outside a React Server Components bundle.
mock.module("server-only", () => ({}));

const { purgeExpiredLogs } = await import("./purge-expired-logs");

const NOW = 1_800_000_000_000;

interface RecordedDelete {
  table: string;
  where: unknown[][];
}

/**
 * Records the DELETEs purgeExpiredLogs issues through the Kysely builder
 * chain (deleteFrom → where → executeTakeFirst). `deleted` is what each
 * table's delete reports; a table in `failing` throws instead.
 */
function fakeDb(deleted: Record<string, number> = {}, failing: readonly string[] = []) {
  const deletes: RecordedDelete[] = [];
  const db = {
    deleteFrom(table: string) {
      const recorded: RecordedDelete = { table, where: [] };
      deletes.push(recorded);
      const builder = {
        where(...args: unknown[]) {
          recorded.where.push(args);
          return builder;
        },
        async executeTakeFirst() {
          if (failing.includes(table)) throw new Error(`delete from ${table} failed`);
          return { numDeletedRows: BigInt(deleted[table] ?? 0) };
        },
      };
      return builder;
    },
  };
  return { db: db as unknown as Kysely<AuthDatabase>, deletes };
}

describe("purgeExpiredLogs", () => {
  test("deletes each log's rows created before its own cutoff and counts them", async () => {
    const { db, deletes } = fakeDb({ audit_events: 12, errors: 3, user_email_log: 1 });
    const purge = await purgeExpiredLogs(db, { audit_events: 90, server_errors: 30, user_email_log: 365 }, NOW);

    expect(deletes).toEqual([
      { table: "audit_events", where: [["created_at", "<", NOW - 90 * DAY_MS]] },
      { table: "errors", where: [["created_at", "<", NOW - 30 * DAY_MS]] },
      { table: "user_email_log", where: [["created_at", "<", NOW - 365 * DAY_MS]] },
    ]);
    expect(purge.failures).toEqual([]);
    expect(purge.logs).toEqual({
      audit_events: { retention_days: 90, deleted: 12, cutoff_ms: NOW - 90 * DAY_MS },
      server_errors: { retention_days: 30, deleted: 3, cutoff_ms: NOW - 30 * DAY_MS },
      user_email_log: { retention_days: 365, deleted: 1, cutoff_ms: NOW - 365 * DAY_MS },
    });
  });

  test("leaves a log whose retention is off alone", async () => {
    const { db, deletes } = fakeDb({ audit_events: 5 });
    const purge = await purgeExpiredLogs(db, { audit_events: 90, server_errors: 0, user_email_log: 0 }, NOW);

    expect(deletes.map((d) => d.table)).toEqual(["audit_events"]);
    expect(purge.logs.server_errors).toEqual({ retention_days: 0, deleted: 0, cutoff_ms: null });
    expect(purge.logs.user_email_log).toEqual({ retention_days: 0, deleted: 0, cutoff_ms: null });
  });

  test("a failing log is reported, not thrown, and the other logs are still purged", async () => {
    const { db, deletes } = fakeDb({ audit_events: 2, user_email_log: 4 }, ["errors"]);
    const purge = await purgeExpiredLogs(db, { audit_events: 90, server_errors: 90, user_email_log: 90 }, NOW);

    expect(deletes.map((d) => d.table)).toEqual(["audit_events", "errors", "user_email_log"]);
    expect(purge.failures).toHaveLength(1);
    expect(purge.failures[0]?.log).toBe("server_errors");
    expect(purge.failures[0]?.cutoff_ms).toBe(NOW - 90 * DAY_MS);
    expect(purge.failures[0]?.error).toBeInstanceOf(Error);
    expect(purge.logs.audit_events.deleted).toBe(2);
    expect(purge.logs.server_errors.deleted).toBe(0);
    expect(purge.logs.user_email_log.deleted).toBe(4);
  });
});
