import { describe, expect, test } from "bun:test";
import { RollupAccumulator } from "./aggregate-rollup";
import { userEmailLogDimensions, serverErrorDimensions } from "./row-dimensions";
import type { RollupRow } from "./rollup-logs";

function uid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function email(n: number, provider: string, email_type = "email_verification", status = "sent") {
  return userEmailLogDimensions({ uid: uid(n), email_type, source: "registration", status, recipient: `u${n}@${provider}` });
}

function total(rows: RollupRow[]): number {
  return rows.reduce((sum, row) => sum + row.events, 0);
}

describe("RollupAccumulator", () => {
  test("keeps groups of at least the minimum size as they are", () => {
    const acc = new RollupAccumulator("user_email_log");
    for (let n = 1; n <= 5; n++) acc.add(email(n, "gmail.com"));
    acc.add(email(1, "gmail.com")); // a second e-mail to the same person
    const rows = acc.finish(5);
    expect(rows).toEqual([
      {
        dimensions: { email_type: "email_verification", status: "sent", source: "registration", provider: "gmail" },
        events: 6,
        people: 5,
      },
    ]);
    expect(acc.rowsRead).toBe(6);
  });

  test("folds small groups into their primary dimensions, then into one suppressed row", () => {
    const acc = new RollupAccumulator("user_email_log");
    for (let n = 1; n <= 3; n++) acc.add(email(n, "gmail.com"));
    for (let n = 4; n <= 6; n++) acc.add(email(n, "icloud.com"));
    acc.add(email(7, "their-own-name.ca", "password_reset", "failed"));
    const rows = acc.finish(5);

    expect(rows).toEqual([
      {
        dimensions: { email_type: "email_verification", status: "sent", source: "*", provider: "*" },
        events: 6,
        people: 6,
      },
      {
        dimensions: { email_type: "*", status: "*", source: "*", provider: "*" },
        events: 1,
        people: null,
      },
    ]);
    expect(total(rows)).toBe(7);
  });

  test("never stores a people count between 1 and the minimum, and always adds up to the rows read", () => {
    const acc = new RollupAccumulator("user_email_log");
    const providers = ["gmail.com", "outlook.com", "yahoo.com", "proton.me", "x.ca"];
    for (let n = 1; n <= 40; n++) acc.add(email(n % 13, providers[n % providers.length] as string, n % 3 ? "email_verification" : "password_reset"));
    for (const k of [2, 3, 5, 10, 50]) {
      const rows = acc.finish(k);
      expect(total(rows), `k=${k}`).toBe(40);
      for (const row of rows) {
        if (row.people !== null) expect(row.people === 0 || row.people >= k, `k=${k} ${JSON.stringify(row)}`).toBe(true);
      }
    }
  });

  test("keeps rows that involve nobody in full detail", () => {
    const acc = new RollupAccumulator("server_errors");
    acc.add(serverErrorDimensions({ name: "TimeoutError", op_name: "send_mail", route: "/api/auth/register", uid: null }));
    acc.add(serverErrorDimensions({ name: "TimeoutError", op_name: "send_mail", route: "/api/auth/register", uid: null }));
    acc.add(serverErrorDimensions({ name: "TypeError", op_name: "whoami", route: "/api/me", uid: uid(1) }));
    expect(acc.finish(5)).toEqual([
      { dimensions: { name: "TimeoutError", op_name: "send_mail", route: "/api/auth/register" }, events: 2, people: 0 },
      { dimensions: { name: "*", op_name: "*", route: "*" }, events: 1, people: null },
    ]);
  });

  test("refuses a minimum group size under 2", () => {
    expect(() => new RollupAccumulator("server_errors").finish(1)).toThrow(RangeError);
  });

  test("an empty day stores nothing", () => {
    expect(new RollupAccumulator("audit_events").finish(5)).toEqual([]);
  });
});
