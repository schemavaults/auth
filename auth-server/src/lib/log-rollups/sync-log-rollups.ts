import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  listRollupRowsForDay,
  listUnsyncedRollupDays,
  markRollupDaySynced,
  recordRollupDaySyncFailure,
} from "@/lib/auth-db/log-rollups";
import {
  LOG_ROLLUP_DOCUMENT_SCHEMA,
  LOG_ROLLUP_SIGNATURE_HEADER,
  MIN_SYNC_SECRET_LENGTH,
  isUsableSyncUrl,
  rollupIdempotencyKey,
  signRollupBody,
  type LogRollupDocument,
} from "./rollup-document";

/** Days pushed per run. */
export const MAX_SYNC_DAYS_PER_RUN = 100;

/** How long one push may take. */
export const SYNC_TIMEOUT_MS = 10_000;

export type LogRollupSyncSkipReason = "no_sync_url" | "invalid_sync_url" | "missing_secret";

export interface LogRollupSync {
  /** Why nothing was pushed, or null when the push ran. */
  skipped: LogRollupSyncSkipReason | null;
  /** Days pushed and accepted (2xx). */
  pushed: number;
  /** The day the run stopped at, when a push failed. */
  failed: { log: string; day: string; error: string } | null;
  /** Whether unsynced days were left for the next run (failure or the per-run cap). */
  more_pending: boolean;
}

/** The queries the push uses; tests replace them. */
export interface SyncStore {
  listUnsyncedRollupDays: typeof listUnsyncedRollupDays;
  listRollupRowsForDay: typeof listRollupRowsForDay;
  markRollupDaySynced: typeof markRollupDaySynced;
  recordRollupDaySyncFailure: typeof recordRollupDaySyncFailure;
}

const DATABASE_STORE: SyncStore = {
  listUnsyncedRollupDays,
  listRollupRowsForDay,
  markRollupDaySynced,
  recordRollupDaySyncFailure,
};

export interface SyncLogRollupsOptions {
  store?: SyncStore;
  sync_url: string;
  secret: string | undefined;
  deployment: string | null;
  now_ms?: number;
  fetch?: typeof fetch;
  max_days?: number;
  timeout_ms?: number;
}

function describe(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

/**
 * Pushes rolled-up days not pushed yet to the sync URL, oldest first, one
 * signed JSON POST per (log, day) with an `Idempotency-Key`, so a receiver
 * can safely see a day twice. Stops at the first failure (recorded on the
 * day and retried next run). Never throws on a failed push; throws only
 * when the database cannot be read.
 */
export async function syncLogRollups(db: Kysely<AuthDatabase>, options: SyncLogRollupsOptions): Promise<LogRollupSync> {
  const result: LogRollupSync = { skipped: null, pushed: 0, failed: null, more_pending: false };
  if (options.sync_url === "") return { ...result, skipped: "no_sync_url" };
  if (!isUsableSyncUrl(options.sync_url)) return { ...result, skipped: "invalid_sync_url" };
  const secret: string = options.secret ?? "";
  if (secret.length < MIN_SYNC_SECRET_LENGTH) return { ...result, skipped: "missing_secret" };

  const store: SyncStore = options.store ?? DATABASE_STORE;
  const doFetch: typeof fetch = options.fetch ?? fetch;
  const max_days: number = options.max_days ?? MAX_SYNC_DAYS_PER_RUN;
  const timeout_ms: number = options.timeout_ms ?? SYNC_TIMEOUT_MS;
  // One more than the cap, to know whether days are left over.
  const days = await store.listUnsyncedRollupDays(db, max_days + 1);
  result.more_pending = days.length > max_days;

  for (const day of days.slice(0, max_days)) {
    const document: LogRollupDocument = {
      schema: LOG_ROLLUP_DOCUMENT_SCHEMA,
      source: "auth-server",
      deployment: options.deployment,
      log: day.log,
      day: day.day,
      min_group_size: day.min_group_size,
      rows_read: day.rows_read,
      rows: await store.listRollupRowsForDay(db, day.log, day.day),
      rolled_up_at: day.rolled_up_at,
    };
    const body: string = JSON.stringify(document);
    const now_ms: number = options.now_ms ?? Date.now();
    let error: string | null = null;
    try {
      const response: Response = await doFetch(options.sync_url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": rollupIdempotencyKey(document),
          [LOG_ROLLUP_SIGNATURE_HEADER]: signRollupBody(body, secret, now_ms / 1000),
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(timeout_ms),
      });
      if (!response.ok) error = `HTTP ${response.status}`;
    } catch (thrown: unknown) {
      error = describe(thrown);
    }
    if (error === null) {
      await store.markRollupDaySynced(db, day.log, day.day, now_ms);
      result.pushed += 1;
      continue;
    }
    await store.recordRollupDaySyncFailure(db, day.log, day.day, error);
    result.failed = { log: day.log, day: day.day, error };
    result.more_pending = true;
    break;
  }
  return result;
}
