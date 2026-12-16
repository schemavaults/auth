import { createHmac } from "node:crypto";
import { describe, expect, mock, test } from "bun:test";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

mock.module("server-only", () => ({}));

const state = {
  days: [] as { log: string; day: string; min_group_size: number; rows_read: number; rolled_up_at: number }[],
  synced: [] as string[],
  failures: [] as string[],
};

const store = {
  listUnsyncedRollupDays: async (_db: unknown, limit: number) => state.days.slice(0, limit),
  listRollupRowsForDay: async () => [{ dimensions: { event_type: "sign_in_succeeded" }, events: 9, people: 6 }],
  markRollupDaySynced: async (_db: unknown, log: string, day: string) => {
    state.synced.push(`${log}:${day}`);
  },
  recordRollupDaySyncFailure: async (_db: unknown, log: string, day: string, error: string) => {
    state.failures.push(`${log}:${day}:${error}`);
  },
} as unknown as SyncStore;

const { syncLogRollups } = await import("./sync-log-rollups");
type SyncStore = import("./sync-log-rollups").SyncStore;

const db = {} as Kysely<AuthDatabase>;
const SECRET = "s".repeat(32);
const URL_ = "https://ingest.example.com/rollups";

function reset(n: number): void {
  state.days = Array.from({ length: n }, (_, i) => ({
    log: "audit_events",
    day: `2026-12-0${i + 1}`,
    min_group_size: 5,
    rows_read: 9,
    rolled_up_at: 1,
  }));
  state.synced = [];
  state.failures = [];
}

describe("syncLogRollups", () => {
  test("skips without a URL, with a non-https URL, or without a long enough secret", async () => {
    reset(1);
    expect((await syncLogRollups(db, { store, sync_url: "", secret: SECRET, deployment: null })).skipped).toBe("no_sync_url");
    expect((await syncLogRollups(db, { store, sync_url: "http://x.example", secret: SECRET, deployment: null })).skipped).toBe(
      "invalid_sync_url",
    );
    expect((await syncLogRollups(db, { store, sync_url: URL_, secret: "short", deployment: null })).skipped).toBe("missing_secret");
    expect(state.synced).toEqual([]);
  });

  test("POSTs each day signed, with an idempotency key, and marks it synced", async () => {
    reset(2);
    const requests: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return new Response(null, { status: 202 });
    }) as unknown as typeof globalThis.fetch;
    const result = await syncLogRollups(db, { store, sync_url: URL_, secret: SECRET, deployment: "auth.example.com", fetch, now_ms: 1_700_000_000_000 });

    expect(result).toEqual({ skipped: null, pushed: 2, failed: null, more_pending: false });
    expect(state.synced).toEqual(["audit_events:2026-12-01", "audit_events:2026-12-02"]);
    const first = requests[0] as { url: string; init: RequestInit };
    const headers = first.init.headers as Record<string, string>;
    expect(first.url).toBe(URL_);
    expect(headers["Idempotency-Key"]).toBe("auth-server:audit_events:2026-12-01");
    const body = first.init.body as string;
    const expected = createHmac("sha256", SECRET).update(`1700000000.${body}`).digest("hex");
    expect(headers["X-SchemaVaults-Signature"]).toBe(`t=1700000000,v1=${expected}`);
    const document = JSON.parse(body) as { schema: string; deployment: string; rows: unknown[] };
    expect(document.schema).toBe("schemavaults.log-rollup.v1");
    expect(document.deployment).toBe("auth.example.com");
    expect(document.rows).toHaveLength(1);
  });

  test("stops at the first failed push and records it", async () => {
    reset(3);
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return new Response(null, { status: calls === 2 ? 503 : 200 });
    }) as unknown as typeof globalThis.fetch;
    const result = await syncLogRollups(db, { store, sync_url: URL_, secret: SECRET, deployment: null, fetch });

    expect(calls).toBe(2);
    expect(result.pushed).toBe(1);
    expect(result.failed).toEqual({ log: "audit_events", day: "2026-12-02", error: "HTTP 503" });
    expect(result.more_pending).toBe(true);
    expect(state.failures).toEqual(["audit_events:2026-12-02:HTTP 503"]);
  });

  test("leaves days over the per-run cap for the next run", async () => {
    reset(3);
    const fetch = (async () => new Response(null, { status: 200 })) as unknown as typeof globalThis.fetch;
    const result = await syncLogRollups(db, { store, sync_url: URL_, secret: SECRET, deployment: null, fetch, max_days: 2 });
    expect(result.pushed).toBe(2);
    expect(result.more_pending).toBe(true);
  });
});
