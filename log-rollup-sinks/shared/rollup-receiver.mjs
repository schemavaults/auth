// Shared by the log rollup receivers (aws-dynamodb/, gcp-bigtable/): checks
// that a push came from the auth server and is a well-formed
// `schemavaults.log-rollup.v1` document, then hands it to the store. No
// dependencies beyond Node's own `node:crypto`, so each receiver deploys it
// as is. The sender is auth-server/src/lib/log-rollups/sync-log-rollups.ts.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const LOG_ROLLUP_DOCUMENT_SCHEMA = "schemavaults.log-rollup.v1";
export const SIGNATURE_HEADER = "x-schemavaults-signature";
/** Signatures older or newer than this (seconds) are refused, so a captured push can't be replayed later. */
export const MAX_CLOCK_SKEW_S = 300;
/** Same floor as the auth server's PRIVATE_LOG_ROLLUP_SYNC_SECRET. */
export const MIN_SECRET_LENGTH = 32;
/** Largest body accepted (a day of one log is far smaller). */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 50_000;

export const ROLLUP_LOGS = Object.freeze(["audit_events", "server_errors", "user_email_log", "client_errors"]);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A host name, optionally with a port. Used inside store keys, so never `#`. */
const DEPLOYMENT = /^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/;
const DIMENSION_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_DIMENSION_VALUE_LENGTH = 300;

/** A refused request: `status` is the HTTP status to answer with. */
export class RejectedRequest extends Error {
  constructor(status, message) {
    super(message);
    this.name = "RejectedRequest";
    this.status = status;
  }
}

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Checks `X-SchemaVaults-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`
 * against the shared secret, in constant time, and refuses a timestamp
 * more than MAX_CLOCK_SKEW_S away from `now_s`. Throws RejectedRequest(401).
 */
export function verifySignature(rawBody, header, secret, now_s) {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) {
    throw new RejectedRequest(500, "The receiver's shared secret is not configured");
  }
  if (typeof header !== "string" || header.length > 512) throw new RejectedRequest(401, "Missing signature");
  const parts = Object.fromEntries(
    header.split(",").map((part) => {
      const index = part.indexOf("=");
      return index < 0 ? [part.trim(), ""] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!/^\d{1,12}$/.test(parts.t ?? "") || !Number.isSafeInteger(t)) throw new RejectedRequest(401, "Bad signature");
  if (Math.abs(now_s - t) > MAX_CLOCK_SKEW_S) throw new RejectedRequest(401, "Signature expired");
  if (!/^[0-9a-f]{64}$/.test(parts.v1 ?? "")) throw new RejectedRequest(401, "Bad signature");
  const expected = createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest();
  const given = Buffer.from(parts.v1, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new RejectedRequest(401, "Bad signature");
  }
}

function checkDimensions(dimensions, index) {
  if (dimensions === null || typeof dimensions !== "object" || Array.isArray(dimensions)) {
    throw new RejectedRequest(400, `rows[${index}].dimensions must be an object`);
  }
  for (const [name, value] of Object.entries(dimensions)) {
    if (!DIMENSION_NAME.test(name)) throw new RejectedRequest(400, `rows[${index}] has a bad dimension name`);
    const ok =
      value === null ||
      typeof value === "boolean" ||
      (typeof value === "string" && value.length <= MAX_DIMENSION_VALUE_LENGTH);
    if (!ok) throw new RejectedRequest(400, `rows[${index}].dimensions.${name} must be a short string, a boolean or null`);
  }
}

/** Parses and checks a pushed document. Throws RejectedRequest(400) when it is not one. */
export function parseRollupDocument(rawBody) {
  let document;
  try {
    document = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody);
  } catch {
    throw new RejectedRequest(400, "Body is not JSON");
  }
  if (document === null || typeof document !== "object") throw new RejectedRequest(400, "Body is not an object");
  if (document.schema !== LOG_ROLLUP_DOCUMENT_SCHEMA) throw new RejectedRequest(400, "Unknown schema");
  if (typeof document.source !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(document.source)) {
    throw new RejectedRequest(400, "Bad source");
  }
  if (document.deployment !== null && (typeof document.deployment !== "string" || !DEPLOYMENT.test(document.deployment))) {
    throw new RejectedRequest(400, "Bad deployment");
  }
  if (!ROLLUP_LOGS.includes(document.log)) throw new RejectedRequest(400, "Unknown log");
  if (typeof document.day !== "string" || !DAY.test(document.day)) throw new RejectedRequest(400, "Bad day");
  if (!Number.isSafeInteger(document.min_group_size) || document.min_group_size < 2) {
    throw new RejectedRequest(400, "Bad min_group_size");
  }
  if (!isNonNegativeInteger(document.rows_read)) throw new RejectedRequest(400, "Bad rows_read");
  if (!isNonNegativeInteger(document.rolled_up_at)) throw new RejectedRequest(400, "Bad rolled_up_at");
  if (!Array.isArray(document.rows) || document.rows.length > MAX_ROWS) throw new RejectedRequest(400, "Bad rows");
  document.rows.forEach((row, index) => {
    if (row === null || typeof row !== "object") throw new RejectedRequest(400, `rows[${index}] must be an object`);
    checkDimensions(row.dimensions, index);
    if (!Number.isSafeInteger(row.events) || row.events < 1) throw new RejectedRequest(400, `rows[${index}].events`);
    if (row.people !== null && !isNonNegativeInteger(row.people)) throw new RejectedRequest(400, `rows[${index}].people`);
  });
  return document;
}

/** The same JSON for the same dimensions whatever their order. */
export function canonicalDimensions(dimensions) {
  const sorted = {};
  for (const name of Object.keys(dimensions).sort()) sorted[name] = dimensions[name];
  return JSON.stringify(sorted);
}

/** A stable 32-hex-character key for a row of a day: re-pushing a day overwrites its rows instead of adding to them. */
export function rowKey(dimensions) {
  return createHash("sha256").update(canonicalDimensions(dimensions)).digest("hex").slice(0, 32);
}

/** Where a document's rows live: one partition per deployment and log. */
export function partitionOf(document) {
  return `${document.deployment ?? "unknown"}#${document.log}`;
}

/**
 * Handles one push: method and size checks, the signature, the document,
 * then `write(document)`. Answers `{ status, body }`; a store failure is a
 * 500 so the auth server pushes the day again on its next run.
 */
export async function receiveRollupPush({ method, rawBody, signature, secret, now_s, write, log = console }) {
  try {
    if (method !== "POST") throw new RejectedRequest(405, "Use POST");
    const size = Buffer.isBuffer(rawBody) ? rawBody.length : Buffer.byteLength(rawBody ?? "", "utf8");
    if (size === 0) throw new RejectedRequest(400, "Empty body");
    if (size > MAX_BODY_BYTES) throw new RejectedRequest(413, "Body too large");
    verifySignature(rawBody, signature, secret, now_s);
    const document = parseRollupDocument(rawBody);
    const written = await write(document);
    return { status: 200, body: { ok: true, log: document.log, day: document.day, rows: written } };
  } catch (error) {
    if (error instanceof RejectedRequest) {
      if (error.status >= 500) log.error(`[log-rollup-receiver] ${error.message}`);
      return { status: error.status, body: { ok: false, error: error.message } };
    }
    log.error("[log-rollup-receiver] store write failed", error);
    return { status: 500, body: { ok: false, error: "Store write failed" } };
  }
}
