import { describe, expect, test } from "bun:test";
import { SERVER_SETTING_DEFINITIONS } from "@/lib/auth-db/server-settings/server-setting-keys";
import { DAY_MS, RETAINED_LOGS, RETAINED_LOG_NAMES, retentionCutoffMs } from "./retained-logs";

const NOW = 1_800_000_000_000;

describe("retentionCutoffMs", () => {
  test("is the retention period before now", () => {
    expect(retentionCutoffMs(90, NOW)).toBe(NOW - 90 * DAY_MS);
    expect(retentionCutoffMs(1, NOW)).toBe(NOW - DAY_MS);
  });

  test("is null while retention is off", () => {
    expect(retentionCutoffMs(0, NOW)).toBeNull();
    expect(retentionCutoffMs(-1, NOW)).toBeNull();
    expect(retentionCutoffMs(Number.NaN, NOW)).toBeNull();
  });
});

describe("RETAINED_LOGS", () => {
  test("lists every log once, in purge order", () => {
    expect<string[]>([...RETAINED_LOG_NAMES].sort()).toEqual(Object.keys(RETAINED_LOGS).sort());
    expect(new Set(RETAINED_LOG_NAMES).size).toBe(RETAINED_LOG_NAMES.length);
  });

  test("each log's setting is a 0..3650 day number defaulting to 90 (the privacy policy's period)", () => {
    for (const log of RETAINED_LOG_NAMES) {
      const definition = SERVER_SETTING_DEFINITIONS[RETAINED_LOGS[log].setting];
      expect(definition.valueType, log).toBe("number");
      expect(definition.defaultValue, log).toBe(90);
      expect(definition.schema.safeParse(0).success, `${log} accepts 0 (keep)`).toBe(true);
      expect(definition.schema.safeParse(3650).success, `${log} accepts 3650`).toBe(true);
      expect(definition.schema.safeParse(3651).success, `${log} refuses 3651`).toBe(false);
      expect(definition.schema.safeParse(-1).success, `${log} refuses -1`).toBe(false);
      expect(definition.schema.safeParse(1.5).success, `${log} refuses fractions`).toBe(false);
      expect(definition.description, log).toContain("/api/admin/logs/purge-expired");
    }
  });

  test("client error reports keep their own retention job", () => {
    expect(Object.values(RETAINED_LOGS).map((log) => log.table)).not.toContain("client_errors");
  });
});
