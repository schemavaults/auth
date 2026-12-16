/**
 * The JSON document the roll-up job pushes for each (log, day) to the sync
 * URL (`log_rollup_sync_url`), and the signature that lets the receiver
 * check it came from this deployment. Server-side (node:crypto), pure.
 *
 * Signature header, like the common webhook scheme:
 *   X-SchemaVaults-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">
 * keyed with PRIVATE_LOG_ROLLUP_SYNC_SECRET. Receivers should recompute it
 * over the raw body, compare in constant time and refuse old timestamps.
 */
import { createHmac } from "node:crypto";
import type { RollupLog, RollupRow } from "./rollup-logs";

export { isUsableSyncUrl } from "./sync-url";

export const LOG_ROLLUP_DOCUMENT_SCHEMA = "schemavaults.log-rollup.v1" as const;
export const LOG_ROLLUP_SIGNATURE_HEADER = "X-SchemaVaults-Signature" as const;
export const LOG_ROLLUP_SYNC_SECRET_ENV_VAR = "PRIVATE_LOG_ROLLUP_SYNC_SECRET" as const;

/** Shortest sync secret accepted. */
export const MIN_SYNC_SECRET_LENGTH = 32;

export interface LogRollupDocument {
  schema: typeof LOG_ROLLUP_DOCUMENT_SCHEMA;
  /** The service whose logs were rolled up. */
  source: "auth-server";
  /** Host of the deployment (`auth.schemavaults.com`), or null when unknown. */
  deployment: string | null;
  log: RollupLog;
  /** The UTC day (`YYYY-MM-DD`). */
  day: string;
  /** The minimum group size the day was rolled up with. */
  min_group_size: number;
  /** Log rows counted (the sum of `rows[].events`). */
  rows_read: number;
  rows: readonly RollupRow[];
  /** When the day was rolled up (Unix epoch ms). */
  rolled_up_at: number;
}

/** The value of the `Idempotency-Key` header: the same day always sends the same key. */
export function rollupIdempotencyKey(document: Pick<LogRollupDocument, "source" | "log" | "day">): string {
  return `${document.source}:${document.log}:${document.day}`;
}

export function signRollupBody(body: string, secret: string, now_s: number): string {
  const t: number = Math.floor(now_s);
  const v1: string = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

/** The host of the auth server's URL, or null when it is missing or not a URL. */
export function deploymentHost(authServerUrl: string | undefined): string | null {
  if (!authServerUrl) return null;
  try {
    return new URL(authServerUrl).host || null;
  } catch {
    return null;
  }
}
