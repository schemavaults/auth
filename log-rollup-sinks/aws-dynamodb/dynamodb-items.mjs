// Turns a pushed log rollup document into DynamoDB items (low-level
// attribute-value format, so the receiver needs only @aws-sdk/client-dynamodb,
// which the Lambda Node.js runtime already includes).
//
// Key design, for queries by log and day range:
//   pk = "<deployment>#<log>"            e.g. "auth.schemavaults.com#audit_events"
//   sk = "<day>#<row key>"                one item per counted row
//   sk = "<day>#_day"                     the day's summary (rows_read, min_group_size...)
// so `pk = :p AND sk BETWEEN "2026-12-01" AND "2026-12-31~"` reads a month.
import { partitionOf, rowKey } from "../shared/rollup-receiver.mjs";

export const DAY_SUMMARY_SUFFIX = "_day";

function attribute(value) {
  if (value === null || value === undefined) return { NULL: true };
  if (typeof value === "boolean") return { BOOL: value };
  if (typeof value === "number") return { N: String(value) };
  if (typeof value === "string") return { S: value };
  if (typeof value === "object") {
    const map = {};
    for (const [key, inner] of Object.entries(value)) map[key] = attribute(inner);
    return { M: map };
  }
  throw new TypeError(`Cannot store a ${typeof value}`);
}

function item(fields) {
  const result = {};
  for (const [key, value] of Object.entries(fields)) result[key] = attribute(value);
  return result;
}

/** Every item a document writes: its rows, then the day's summary (written last, so it marks a complete day). */
export function rollupItems(document, received_at) {
  const pk = partitionOf(document);
  const common = {
    deployment: document.deployment,
    log: document.log,
    day: document.day,
    source: document.source,
    received_at,
  };
  const rows = document.rows.map((row) =>
    item({
      pk,
      sk: `${document.day}#${rowKey(row.dimensions)}`,
      ...common,
      dimensions: row.dimensions,
      events: row.events,
      people: row.people,
    }),
  );
  const summary = item({
    pk,
    sk: `${document.day}#${DAY_SUMMARY_SUFFIX}`,
    ...common,
    rows: document.rows.length,
    rows_read: document.rows_read,
    min_group_size: document.min_group_size,
    rolled_up_at: document.rolled_up_at,
  });
  return [...rows, summary];
}

/** BatchWriteItem takes at most 25 items. */
export function batches(items, size = 25) {
  const result = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

const MAX_ATTEMPTS = 6;

/**
 * Writes items in batches of 25 through `send(RequestItems)` (a
 * BatchWriteItem call), retrying with backoff the items DynamoDB leaves
 * unprocessed. Throws when some are still left after MAX_ATTEMPTS.
 */
export async function writeItems(table, items, send, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  for (const batch of batches(items)) {
    let pending = { [table]: batch.map((Item) => ({ PutRequest: { Item } })) };
    for (let attempt = 1; Object.keys(pending).length > 0; attempt += 1) {
      if (attempt > MAX_ATTEMPTS) throw new Error("DynamoDB left items unprocessed");
      if (attempt > 1) await sleep(50 * 2 ** attempt);
      const result = await send(pending);
      pending = result.UnprocessedItems ?? {};
    }
  }
}
