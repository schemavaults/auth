import { describe, expect, test } from "bun:test";
import { document } from "../test-helpers.mjs";
import { rowKey } from "../shared/rollup-receiver.mjs";
import { rollupRows } from "./bigtable-rows.mjs";

describe("rollupRows", () => {
  test("one row per counted row, then the day's summary, all at the roll-up time", () => {
    const rows = rollupRows(document());
    expect(rows.map((row) => row.key)).toEqual([
      `auth.example.com#audit_events#2026-12-14#${rowKey({ event_type: "user.signed_in", browser: "chrome", reason: null })}`,
      `auth.example.com#audit_events#2026-12-14#${rowKey({ event_type: "*", browser: "*", reason: "*" })}`,
      "auth.example.com#audit_events#2026-12-14#_day",
    ]);
    const first = rows[0].data.r;
    expect(first.dimensions.value).toBe('{"browser":"chrome","event_type":"user.signed_in","reason":null}');
    expect(first.events.value).toBe("15");
    expect(first.events.timestamp).toEqual(new Date(1765760000000));
    expect(rows[1].data.r.people.value).toBe("");
    expect(rows[2].data.r.rows_read.value).toBe("23");
  });
});
