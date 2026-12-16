import { describe, expect, test } from "bun:test";
import {
  computeAccountDeletionDate,
  DEFAULT_ACCOUNT_DELETION_GRACE_PERIOD_DAYS,
  getAccountDeletionDaysRemaining,
  isAccountDeletionDue,
  MAX_ACCOUNT_DELETION_GRACE_PERIOD_DAYS,
  MIN_ACCOUNT_DELETION_GRACE_PERIOD_DAYS,
} from "./policy";
import { SERVER_SETTING_DEFINITIONS } from "@/lib/auth-db/server-settings/server-setting-keys";

const DAY_MS = 86_400_000;

describe("computeAccountDeletionDate", () => {
  test("adds whole days to the request", () => {
    const requested_at = Date.UTC(2026, 11, 15, 14, 5, 0);
    expect(computeAccountDeletionDate(requested_at, 14)).toBe(Date.UTC(2026, 11, 29, 14, 5, 0));
    expect(computeAccountDeletionDate(requested_at, 1)).toBe(requested_at + DAY_MS);
  });
});

describe("getAccountDeletionDaysRemaining", () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);

  test("rounds a partial day up", () => {
    expect(getAccountDeletionDaysRemaining(now + 1, now)).toBe(1);
    expect(getAccountDeletionDaysRemaining(now + DAY_MS, now)).toBe(1);
    expect(getAccountDeletionDaysRemaining(now + DAY_MS + 1, now)).toBe(2);
    expect(getAccountDeletionDaysRemaining(now + 14 * DAY_MS, now)).toBe(14);
  });

  test("never goes below zero", () => {
    expect(getAccountDeletionDaysRemaining(now, now)).toBe(0);
    expect(getAccountDeletionDaysRemaining(now - 5 * DAY_MS, now)).toBe(0);
  });
});

describe("isAccountDeletionDue", () => {
  const now = 1_000_000;

  test("due once the grace period ended", () => {
    expect(isAccountDeletionDue(now, now)).toBe(true);
    expect(isAccountDeletionDue(now - 1, now)).toBe(true);
    expect(isAccountDeletionDue(now + 1, now)).toBe(false);
  });
});

describe("the grace period setting", () => {
  const setting = SERVER_SETTING_DEFINITIONS.account_deletion_grace_period_days;

  test("defaults to the policy's default and accepts exactly the policy's bounds", () => {
    expect(setting.defaultValue).toBe(DEFAULT_ACCOUNT_DELETION_GRACE_PERIOD_DAYS);
    expect(setting.schema.safeParse(MIN_ACCOUNT_DELETION_GRACE_PERIOD_DAYS).success).toBe(true);
    expect(setting.schema.safeParse(MAX_ACCOUNT_DELETION_GRACE_PERIOD_DAYS).success).toBe(true);
    expect(setting.schema.safeParse(MIN_ACCOUNT_DELETION_GRACE_PERIOD_DAYS - 1).success).toBe(false);
    expect(setting.schema.safeParse(MAX_ACCOUNT_DELETION_GRACE_PERIOD_DAYS + 1).success).toBe(false);
    expect(setting.schema.safeParse(1.5).success).toBe(false);
  });

  test("self-deletion is allowed by default", () => {
    expect(SERVER_SETTING_DEFINITIONS.allow_account_self_deletion.defaultValue).toBe(true);
  });
});
