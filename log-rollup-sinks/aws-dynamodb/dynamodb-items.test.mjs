import { describe, expect, test } from "bun:test";
import { document } from "../test-helpers.mjs";
import { rowKey } from "../shared/rollup-receiver.mjs";
import { batches, rollupItems, writeItems } from "./dynamodb-items.mjs";

describe("rollupItems", () => {
  test("one item per row keyed by day and row, then the day's summary", () => {
    const items = rollupItems(document(), 42);
    expect(items).toHaveLength(3);
    const [first, , summary] = items;
    expect(first.pk).toEqual({ S: "auth.example.com#audit_events" });
    expect(first.sk).toEqual({ S: `2026-12-14#${rowKey({ event_type: "user.signed_in", browser: "chrome", reason: null })}` });
    expect(first.events).toEqual({ N: "15" });
    expect(first.dimensions).toEqual({
      M: { event_type: { S: "user.signed_in" }, browser: { S: "chrome" }, reason: { NULL: true } },
    });
    expect(items[1].people).toEqual({ NULL: true });
    expect(summary.sk).toEqual({ S: "2026-12-14#_day" });
    expect(summary.rows_read).toEqual({ N: "23" });
    expect(summary.received_at).toEqual({ N: "42" });
  });

  test("a document without a deployment goes under 'unknown'", () => {
    expect(rollupItems(document({ deployment: null }), 1)[0].pk).toEqual({ S: "unknown#audit_events" });
  });
});

describe("writeItems", () => {
  test("writes in batches of 25 and retries what DynamoDB leaves unprocessed", async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ pk: { S: "p" }, sk: { S: String(i) } }));
    expect(batches(items).map((b) => b.length)).toEqual([25, 5]);
    const sent = [];
    let first = true;
    await writeItems(
      "t",
      items,
      async (requestItems) => {
        sent.push(requestItems.t.length);
        if (first) {
          first = false;
          return { UnprocessedItems: { t: requestItems.t.slice(0, 3) } };
        }
        return {};
      },
      async () => {},
    );
    expect(sent).toEqual([25, 3, 5]);
  });

  test("gives up after repeated unprocessed items", async () => {
    const items = [{ pk: { S: "p" }, sk: { S: "1" } }];
    const stuck = async (requestItems) => ({ UnprocessedItems: requestItems });
    await expect(writeItems("t", items, stuck, async () => {})).rejects.toThrow("unprocessed");
  });
});
