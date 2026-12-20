import { createHmac } from "node:crypto";

export const SECRET = "x".repeat(40);

export function document(overrides = {}) {
  return {
    schema: "schemavaults.log-rollup.v1",
    source: "auth-server",
    deployment: "auth.example.com",
    log: "audit_events",
    day: "2026-12-14",
    min_group_size: 5,
    rows_read: 23,
    rows: [
      { dimensions: { event_type: "user.signed_in", browser: "chrome", reason: null }, events: 15, people: 9 },
      { dimensions: { event_type: "*", browser: "*", reason: "*" }, events: 8, people: null },
    ],
    rolled_up_at: 1765760000000,
    ...overrides,
  };
}

/** Signs like auth-server/src/lib/log-rollups/rollup-document.ts. */
export function sign(body, t, secret = SECRET) {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}
