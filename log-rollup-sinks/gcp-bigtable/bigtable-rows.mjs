// Turns a pushed log rollup document into Bigtable rows for table.insert().
//
// Row keys, for prefix scans by log and day:
//   "<deployment>#<log>#<day>#<row key>"   one row per counted row
//   "<deployment>#<log>#<day>#_day"         the day's summary
// One column family, `r` (create it with maxversions=1). Values are strings;
// every cell is written with the day's roll-up time as its timestamp, so a
// re-push of a day overwrites the same cells instead of adding versions.
import { canonicalDimensions, partitionOf, rowKey } from "../shared/rollup-receiver.mjs";

export const COLUMN_FAMILY = "r";
export const DAY_SUMMARY_SUFFIX = "_day";

function cells(values, timestamp) {
  const columns = {};
  for (const [name, value] of Object.entries(values)) {
    columns[name] = { value: value === null ? "" : String(value), timestamp };
  }
  return { [COLUMN_FAMILY]: columns };
}

/** Every row a document writes: its counted rows, then the day's summary (last, so it marks a complete day). */
export function rollupRows(document) {
  const prefix = `${partitionOf(document)}#${document.day}#`;
  const timestamp = new Date(document.rolled_up_at);
  const rows = document.rows.map((row) => ({
    key: `${prefix}${rowKey(row.dimensions)}`,
    data: cells(
      {
        dimensions: canonicalDimensions(row.dimensions),
        events: row.events,
        // Empty when hidden (fewer people than the minimum group size).
        people: row.people,
      },
      timestamp,
    ),
  }));
  const summary = {
    key: `${prefix}${DAY_SUMMARY_SUFFIX}`,
    data: cells(
      {
        source: document.source,
        rows: document.rows.length,
        rows_read: document.rows_read,
        min_group_size: document.min_group_size,
        rolled_up_at: document.rolled_up_at,
      },
      timestamp,
    ),
  };
  return [...rows, summary];
}
