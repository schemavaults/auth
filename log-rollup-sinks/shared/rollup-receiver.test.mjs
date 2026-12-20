import { describe, expect, test } from "bun:test";
import { SECRET, document, sign } from "../test-helpers.mjs";
import {
  MAX_CLOCK_SKEW_S,
  RejectedRequest,
  canonicalDimensions,
  parseRollupDocument,
  receiveRollupPush,
  rowKey,
  verifySignature,
} from "./rollup-receiver.mjs";

const NOW = 1_766_000_000;

function push(overrides = {}) {
  const body = overrides.body ?? JSON.stringify(document());
  const written = [];
  return {
    written,
    run: () =>
      receiveRollupPush({
        method: "POST",
        rawBody: Buffer.from(body),
        signature: sign(body, NOW),
        secret: SECRET,
        now_s: NOW,
        write: async (doc) => {
          written.push(doc);
          return doc.rows.length;
        },
        log: { error() {} },
        ...overrides,
      }),
  };
}

describe("verifySignature", () => {
  const body = '{"a":1}';
  test("accepts the auth server's signature, also as a Buffer body", () => {
    expect(() => verifySignature(body, sign(body, NOW), SECRET, NOW)).not.toThrow();
    expect(() => verifySignature(Buffer.from(body), sign(body, NOW), SECRET, NOW + 10)).not.toThrow();
  });

  test("refuses a wrong secret, a changed body, an old or future timestamp and junk", () => {
    const refusals = [
      () => verifySignature(body, sign(body, NOW, "y".repeat(40)), SECRET, NOW),
      () => verifySignature('{"a":2}', sign(body, NOW), SECRET, NOW),
      () => verifySignature(body, sign(body, NOW - MAX_CLOCK_SKEW_S - 1), SECRET, NOW),
      () => verifySignature(body, sign(body, NOW + MAX_CLOCK_SKEW_S + 1), SECRET, NOW),
      () => verifySignature(body, undefined, SECRET, NOW),
      () => verifySignature(body, "t=abc,v1=00", SECRET, NOW),
      () => verifySignature(body, `t=${NOW},v1=${"0".repeat(64)}`, SECRET, NOW),
    ];
    for (const refusal of refusals) {
      expect(refusal).toThrow(RejectedRequest);
      try {
        refusal();
      } catch (error) {
        expect(error.status).toBe(401);
      }
    }
  });

  test("fails closed without a long enough secret", () => {
    expect(() => verifySignature(body, sign(body, NOW, "short"), "short", NOW)).toThrow("not configured");
  });
});

describe("parseRollupDocument", () => {
  test("accepts a document from the auth server", () => {
    expect(parseRollupDocument(JSON.stringify(document())).rows).toHaveLength(2);
    expect(parseRollupDocument(JSON.stringify(document({ deployment: null }))).deployment).toBeNull();
  });

  test("refuses anything else", () => {
    const bad = [
      "not json",
      JSON.stringify(document({ schema: "v2" })),
      JSON.stringify(document({ log: "server_traces" })),
      JSON.stringify(document({ day: "2026-12-14#x" })),
      JSON.stringify(document({ deployment: "a#b" })),
      JSON.stringify(document({ min_group_size: 1 })),
      JSON.stringify(document({ rows: [{ dimensions: { event_type: "x" }, events: 0, people: 1 }] })),
      JSON.stringify(document({ rows: [{ dimensions: { event_type: { nested: true } }, events: 1, people: 1 }] })),
      JSON.stringify(document({ rows: [{ dimensions: { "Bad Name": "x" }, events: 1, people: 1 }] })),
      JSON.stringify(document({ rows: [{ dimensions: {}, events: 1, people: -1 }] })),
    ];
    for (const body of bad) expect(() => parseRollupDocument(body), body).toThrow(RejectedRequest);
  });
});

describe("rowKey", () => {
  test("is the same whatever the order of the dimensions, and differs between rows", () => {
    expect(rowKey({ a: "1", b: null })).toBe(rowKey({ b: null, a: "1" }));
    expect(rowKey({ a: "1" })).not.toBe(rowKey({ a: "2" }));
    expect(rowKey({ a: "1" })).toMatch(/^[0-9a-f]{32}$/);
    expect(canonicalDimensions({ b: true, a: "x" })).toBe('{"a":"x","b":true}');
  });
});

describe("receiveRollupPush", () => {
  test("writes a signed document and answers 200", async () => {
    const { run, written } = push();
    expect(await run()).toEqual({ status: 200, body: { ok: true, log: "audit_events", day: "2026-12-14", rows: 2 } });
    expect(written).toHaveLength(1);
  });

  test("writes nothing for an unsigned, non-POST or oversized request", async () => {
    for (const overrides of [{ signature: "t=1,v1=" }, { method: "GET" }, { rawBody: Buffer.alloc(6 * 1024 * 1024) }]) {
      const { run, written } = push(overrides);
      const result = await run();
      expect(result.status).toBeGreaterThanOrEqual(400);
      expect(written).toEqual([]);
    }
  });

  test("answers 500 when the store fails, so the auth server pushes the day again", async () => {
    const { run } = push({
      write: async () => {
        throw new Error("store down");
      },
    });
    expect(await run()).toEqual({ status: 500, body: { ok: false, error: "Store write failed" } });
  });
});
