import { describe, expect, test } from "bun:test";
import {
  ACCOUNT_DELETION_LEGAL_RETENTION_NOTE,
  buildAccountDeletionDeletedItems,
  buildAccountDeletionScheduledTemplateProps,
  formatAccountDeletionEmailDate,
  getAccountDeletionRecipientName,
  getAccountDeletionScheduledSubject,
} from "./account-deletion-template-props";
import type { AccountDeletionImpact } from "./types";

const NO_IMPACT: AccountDeletionImpact = {
  organizations_deleted: [],
  organization_memberships_removed: 0,
  owned_apps_deleted: 0,
  owned_api_servers_deleted: 0,
};

const requested_at = Date.UTC(2026, 11, 15, 14, 5, 30);
const scheduled_for = Date.UTC(2026, 11, 29, 14, 5, 30);

describe("formatAccountDeletionEmailDate", () => {
  test("formats in UTC as the template shows it", () => {
    expect(formatAccountDeletionEmailDate(scheduled_for)).toBe("Dec 29, 2026 14:05 UTC");
    expect(formatAccountDeletionEmailDate(Date.UTC(2027, 0, 3, 4, 7))).toBe("Jan 3, 2027 04:07 UTC");
  });
});

describe("getAccountDeletionRecipientName", () => {
  test("display name, then first name, then nothing", () => {
    expect(getAccountDeletionRecipientName({ display_name: " Jane D ", first_name: "Jane" })).toBe("Jane D");
    expect(getAccountDeletionRecipientName({ display_name: "  ", first_name: "Jane" })).toBe("Jane");
    expect(getAccountDeletionRecipientName({ display_name: null, first_name: null })).toBeUndefined();
    expect(getAccountDeletionRecipientName({})).toBeUndefined();
  });
});

describe("getAccountDeletionScheduledSubject", () => {
  test("names the product", () => {
    expect(getAccountDeletionScheduledSubject("Acme Auth")).toBe("Your Acme Auth account is scheduled for deletion");
  });
});

describe("buildAccountDeletionDeletedItems", () => {
  test("always lists credentials and third-party access", () => {
    expect(buildAccountDeletionDeletedItems(NO_IMPACT).map((item) => item.label)).toEqual([
      "Sign-in credentials",
      "Third-party access",
    ]);
  });

  test("adds the organizations, memberships and owned resources when there are any", () => {
    const items = buildAccountDeletionDeletedItems({
      organizations_deleted: [{ organization_id: "solo-org", organization_name: "Solo" }],
      organization_memberships_removed: 2,
      owned_apps_deleted: 1,
      owned_api_servers_deleted: 0,
    });
    expect(items.slice(2)).toEqual([
      { label: "Organization memberships", detail: "2 organizations" },
      {
        label: "Organizations you are the only member of",
        detail: "1 organization, with its applications and API servers",
      },
      { label: "Applications and API servers you own", detail: "1 application and 0 API servers" },
    ]);
  });

  test("says their applications for several deleted organizations", () => {
    const items = buildAccountDeletionDeletedItems({
      ...NO_IMPACT,
      organizations_deleted: [
        { organization_id: "solo-org", organization_name: "Solo" },
        { organization_id: "side-org", organization_name: "Side" },
      ],
    });
    expect(items.slice(2)).toEqual([
      {
        label: "Organizations you are the only member of",
        detail: "2 organizations, with their applications and API servers",
      },
    ]);
  });
});

describe("buildAccountDeletionScheduledTemplateProps", () => {
  const base = {
    auth_server_url: "https://auth.example.com",
    cancel_token: "abc_DEF-123",
    request: { request_id: "8f6c1f1e-4a39-4f58-9d1f-3f8b6f2d7c10", requested_at, scheduled_for, grace_period_days: 14 },
    account_email: "jane@example.com",
    impact: NO_IMPACT,
    product_name: "Acme Auth",
    now: requested_at,
  };

  test("carries exactly the props the template takes", () => {
    expect(
      buildAccountDeletionScheduledTemplateProps({ ...base, recipient_name: "Jane", requested_by_ip_address: "203.0.113.7" }),
    ).toEqual({
      cancelDeletionUrl: "https://auth.example.com/auth/cancel-account-deletion?token=abc_DEF-123",
      deletionDate: "Dec 29, 2026 14:05 UTC",
      recipientName: "Jane",
      accountEmail: "jane@example.com",
      requestId: "8f6c1f1e-4a39-4f58-9d1f-3f8b6f2d7c10",
      requestedAt: "Dec 15, 2026 14:05 UTC",
      requestedByEmail: "jane@example.com",
      requestedByIpAddress: "203.0.113.7",
      gracePeriodDays: 14,
      daysRemaining: 14,
      deletedItems: buildAccountDeletionDeletedItems(NO_IMPACT),
      legalRetentionNote: ACCOUNT_DELETION_LEGAL_RETENTION_NOTE,
      productName: "Acme Auth",
    });
  });

  test("leaves out the name and an address that is not an IP address", () => {
    const props = buildAccountDeletionScheduledTemplateProps({ ...base, requested_by_ip_address: "<script>" });
    expect("recipientName" in props).toBe(false);
    expect("requestedByIpAddress" in props).toBe(false);
    expect("requestedByIpAddress" in buildAccountDeletionScheduledTemplateProps(base)).toBe(false);
  });

  test("counts the days left from when the e-mail is sent", () => {
    const later = requested_at + 10 * 86_400_000 + 1;
    expect(buildAccountDeletionScheduledTemplateProps({ ...base, now: later }).daysRemaining).toBe(4);
  });
});
