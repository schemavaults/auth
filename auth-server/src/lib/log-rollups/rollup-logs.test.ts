import { describe, expect, test } from "bun:test";
import {
  ROLLUP_LOGS,
  ROLLUP_LOG_NAMES,
  isUtcDay,
  lastFinishedUtcDay,
  nextUtcDay,
  rollupDimensionNames,
  utcDay,
  utcDayStartMs,
} from "./rollup-logs";

describe("UTC days", () => {
  test("round-trip and step", () => {
    expect(utcDay(Date.UTC(2026, 11, 15, 23, 59, 59, 999))).toBe("2026-12-15");
    expect(utcDayStartMs("2026-12-15")).toBe(Date.UTC(2026, 11, 15));
    expect(nextUtcDay("2026-12-31")).toBe("2027-01-01");
    expect(lastFinishedUtcDay(Date.UTC(2026, 11, 16, 0, 0, 1))).toBe("2026-12-15");
  });

  test("refuse what is not a day", () => {
    expect(isUtcDay("2026-02-30")).toBe(false);
    expect(isUtcDay("2026-12-1")).toBe(false);
    expect(() => utcDayStartMs("yesterday")).toThrow(RangeError);
  });
});

describe("ROLLUP_LOGS", () => {
  test("lists every log once, with distinct dimensions", () => {
    expect([...ROLLUP_LOG_NAMES].sort() as string[]).toEqual(Object.keys(ROLLUP_LOGS).sort());
    for (const log of ROLLUP_LOG_NAMES) {
      const names = rollupDimensionNames(log);
      expect(new Set(names).size, log).toBe(names.length);
      expect(ROLLUP_LOGS[log].primary.length, log).toBeGreaterThan(0);
    }
  });
});
