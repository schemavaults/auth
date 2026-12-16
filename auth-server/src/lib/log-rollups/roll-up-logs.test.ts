import { describe, expect, mock, test } from "bun:test";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { LogRowsWindow, RolledUpDay } from "@/lib/auth-db/log-rollups";

mock.module("server-only", () => ({}));

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-16T12:00:00.000Z");

interface FakeLog {
  last_day: string | null;
  oldest_ms: number | null;
  /** created_at of each row; every row is a sign-in by a different person. */
  rows: number[];
  failing?: boolean;
}

const state: { logs: Record<string, FakeLog>; stored: RolledUpDay[]; reads: { log: string; window: LogRowsWindow }[] } = {
  logs: {},
  stored: [],
  reads: [],
};

function reader(log: string) {
  return async (_db: unknown, window: LogRowsWindow) => {
    state.reads.push({ log, window });
    const fake = state.logs[log];
    if (fake?.failing) throw new Error(`${log} unreadable`);
    const inDay = (fake?.rows ?? []).filter((t) => t >= window.start_ms && t < window.end_ms).sort((a, b) => a - b);
    const offset = window.after ? inDay.findIndex((t, i) => `${t}:${i}` === window.after?.id) + 1 : 0;
    const page = inDay.slice(offset, offset + window.limit);
    const rows = page.map((t, i) => ({
      audit_event_id: `${t}:${offset + i}`,
      event_type: "sign_in_succeeded",
      actor_uid: `user-${t}-${offset + i}`,
      subject_uid: null,
      organization_id: null,
      client_app_id: null,
      ip_address: null,
      user_agent: null,
      details: null,
      name: "Error",
      op_name: null,
      route: null,
      uid: `user-${t}-${offset + i}`,
      email_type: "email_verification",
      source: "registration",
      status: "sent",
      recipient: "someone@example.com",
    }));
    const lastAt = page[page.length - 1] as number;
    const last = page.length === window.limit ? { created_at: lastAt, id: `${lastAt}:${offset + page.length - 1}` } : null;
    return { rows, next: last };
  };
}

const store = {
  getLastRolledUpDay: async (_db: unknown, log: string) => state.logs[log]?.last_day ?? null,
  getOldestLogRowCreatedAt: async (_db: unknown, log: string) => state.logs[log]?.oldest_ms ?? null,
  insertRolledUpDay: async (_db: unknown, day: RolledUpDay) => {
    state.stored.push(day);
    return true;
  },
  readLogRows: {
    audit_events: reader("audit_events"),
    server_errors: reader("server_errors"),
    user_email_log: reader("user_email_log"),
    client_errors: reader("client_errors"),
  },
} as unknown as RollUpStore;

const { rollUpLogs } = await import("./roll-up-logs");
type RollUpStore = import("./roll-up-logs").RollUpStore;

const db = {} as Kysely<AuthDatabase>;

function reset(logs: Record<string, FakeLog>): void {
  state.logs = logs;
  state.stored = [];
  state.reads = [];
}

describe("rollUpLogs", () => {
  test("rolls up every finished day from the oldest row, oldest first, and leaves today alone", async () => {
    const day1 = Date.parse("2026-12-13T10:00:00.000Z");
    reset({
      audit_events: {
        last_day: null,
        oldest_ms: day1,
        rows: [day1, day1 + 1, day1 + 2, day1 + 3, day1 + 4, day1 + 5, day1 + DAY_MS * 2, NOW],
      },
    });
    const run = await rollUpLogs(db, { store, min_group_size: 5, now_ms: NOW, page_size: 2 });

    expect(run.failures).toEqual([]);
    expect(run.logs.audit_events).toEqual({
      days: 3,
      rows_read: 7,
      first_day: "2026-12-13",
      last_day: "2026-12-15",
      more_pending: false,
    });
    expect(state.stored.map((d) => [d.log, d.day, d.rows_read])).toEqual([
      ["audit_events", "2026-12-13", 6],
      ["audit_events", "2026-12-14", 0],
      ["audit_events", "2026-12-15", 1],
    ]);
    const first = state.stored[0] as RolledUpDay;
    expect(first.rows.reduce((n, r) => n + r.events, 0)).toBe(6);
    expect(first.rows.some((r) => r.people !== null && r.people < 5 && r.people > 0)).toBe(false);
    // Paged two rows at a time.
    expect(state.reads.filter((r) => r.log === "audit_events" && r.window.start_ms === Date.parse("2026-12-13")).length).toBe(4);
    // Logs with no rows and no roll-up yet do nothing.
    expect(run.logs.client_errors.days).toBe(0);
  });

  test("continues after the last rolled-up day and stops at the per-run cap", async () => {
    reset({ server_errors: { last_day: "2026-12-10", oldest_ms: Date.parse("2026-11-01"), rows: [] } });
    const run = await rollUpLogs(db, { store, min_group_size: 5, now_ms: NOW, max_days_per_log: 3 });

    expect(state.stored.map((d) => d.day)).toEqual(["2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(run.logs.server_errors.more_pending).toBe(true);
  });

  test("reports a failing log without stopping the others", async () => {
    reset({
      audit_events: { last_day: "2026-12-14", oldest_ms: Date.parse("2026-12-01"), rows: [], failing: true },
      user_email_log: { last_day: "2026-12-14", oldest_ms: Date.parse("2026-12-01"), rows: [] },
    });
    const run = await rollUpLogs(db, { store, min_group_size: 5, now_ms: NOW });

    expect(run.failures.map((f) => [f.log, f.day])).toEqual([["audit_events", "2026-12-15"]]);
    expect(state.stored.map((d) => [d.log, d.day])).toEqual([["user_email_log", "2026-12-15"]]);
  });
});
