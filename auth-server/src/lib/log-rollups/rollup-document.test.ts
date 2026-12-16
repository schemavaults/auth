import { createHmac } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { deploymentHost, isUsableSyncUrl, rollupIdempotencyKey, signRollupBody } from "./rollup-document";

describe("signRollupBody", () => {
  test("signs the timestamp and body with HMAC-SHA256", () => {
    const body = '{"log":"audit_events"}';
    const expected = createHmac("sha256", "s".repeat(32)).update(`1797465060.${body}`).digest("hex");
    expect(signRollupBody(body, "s".repeat(32), 1797465060.9)).toBe(`t=1797465060,v1=${expected}`);
  });
});

describe("rollupIdempotencyKey", () => {
  test("names the source, log and day", () => {
    expect(rollupIdempotencyKey({ source: "auth-server", log: "user_email_log", day: "2026-12-15" })).toBe(
      "auth-server:user_email_log:2026-12-15",
    );
  });
});

describe("isUsableSyncUrl", () => {
  test("accepts https only, without credentials", () => {
    expect(isUsableSyncUrl("https://ingest.example.com/rollups")).toBe(true);
    expect(isUsableSyncUrl("http://ingest.example.com/rollups")).toBe(false);
    expect(isUsableSyncUrl("https://user:pw@ingest.example.com/")).toBe(false);
    expect(isUsableSyncUrl("not a url")).toBe(false);
  });
});

describe("deploymentHost", () => {
  test("is the auth server URL's host", () => {
    expect(deploymentHost("https://auth.schemavaults.com")).toBe("auth.schemavaults.com");
    expect(deploymentHost(undefined)).toBeNull();
    expect(deploymentHost("::")).toBeNull();
  });
});
