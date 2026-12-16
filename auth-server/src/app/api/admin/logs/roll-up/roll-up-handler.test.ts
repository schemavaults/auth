import { describe, expect, mock, test } from "bun:test";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { LogRollupJobRun } from "@/lib/log-rollups/run-log-rollup";

mock.module("server-only", () => ({}));

const { ROLL_UP_LOGS_ROUTE, rollUpLogsHandler } = await import("./roll-up-handler");

const db = {} as Kysely<AuthDatabase>;
const ADMIN_UID = "77777777-7777-4777-8777-777777777777";

const idle = { days: 0, rows_read: 0, first_day: null, last_day: null, more_pending: false };

function run(overrides: Partial<LogRollupJobRun>): LogRollupJobRun {
  return {
    settings_read: true,
    settings: { enabled: true, min_group_size: 5, sync_url: "" },
    rollup: {
      min_group_size: 5,
      logs: {
        audit_events: { days: 2, rows_read: 40, first_day: "2026-12-13", last_day: "2026-12-14", more_pending: false },
        server_errors: idle,
        user_email_log: idle,
        client_errors: idle,
      },
      failures: [],
    },
    sync: { skipped: "no_sync_url", pushed: 0, failed: null, more_pending: false },
    failed_logs: [],
    sync_failed: false,
    ...overrides,
  };
}

interface Body {
  success: boolean;
  message: string;
  data?: { enabled: boolean; min_group_size: number; logs: Record<string, typeof idle>; sync: { skipped: string | null } };
}

describe("rollUpLogsHandler", () => {
  test("runs the job with the push on and reports per-log summaries", async () => {
    const calls: unknown[] = [];
    const response = await rollUpLogsHandler({
      db,
      uid: ADMIN_UID,
      run: async (inputs) => {
        calls.push(inputs);
        return run({});
      },
    });
    const body = (await response.json()) as Body;

    expect(calls).toEqual([{ db, route: ROLL_UP_LOGS_ROUTE, uid: ADMIN_UID, push: true }]);
    expect(response.status).toBe(200);
    expect(body.data?.enabled).toBe(true);
    expect(body.data?.min_group_size).toBe(5);
    expect(Object.keys(body.data?.logs ?? {}).sort()).toEqual(["audit_events", "client_errors", "server_errors", "user_email_log"]);
    expect(body.data?.logs.audit_events?.days).toBe(2);
    expect(body.data?.sync.skipped).toBe("no_sync_url");
    expect(body.message).toContain("AUDIT_EVENTS: 2 day(s), 40 row(s) counted");
  });

  test("answers 200 with nothing done while roll-ups are off", async () => {
    const response = await rollUpLogsHandler({
      db,
      run: async () => run({ settings: { enabled: false, min_group_size: 5, sync_url: "" }, rollup: null, sync: null }),
    });
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data?.enabled).toBe(false);
    expect(body.data?.logs.client_errors).toEqual(idle);
    expect(body.message).toContain("off");
  });

  test("answers 500 when a log failed, the push failed or the settings were unreadable", async () => {
    const failedLog = await rollUpLogsHandler({ db, run: async () => run({ failed_logs: ["user_email_log"] }) });
    expect(failedLog.status).toBe(500);
    expect(((await failedLog.json()) as Body).message).toStartWith("Failed to roll up USER_EMAIL_LOG.");

    const failedPush = await rollUpLogsHandler({
      db,
      run: async () =>
        run({
          sync: { skipped: null, pushed: 1, failed: { log: "audit_events", day: "2026-12-14", error: "HTTP 503" }, more_pending: true },
          sync_failed: true,
        }),
    });
    expect(failedPush.status).toBe(500);
    expect(((await failedPush.json()) as Body).message).toContain("HTTP 503");

    const unreadable = await rollUpLogsHandler({
      db,
      run: async () => run({ settings_read: false, settings: null, rollup: null, sync: null }),
    });
    expect(unreadable.status).toBe(500);
  });
});
