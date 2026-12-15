import { describe, expect, test } from "bun:test";
import type {
  AccountDeletionDailyReport,
  AccountDeletionReportEntry,
} from "@/lib/account-deletion/load-account-deletion-daily-report";
import { buildAccountDeletionsSection } from "./buildAccountDeletionsSection";
import type { ReportSection } from "./reportHtmlHelpers";

const AUTH_SERVER_URI = "https://auth.example.com";
const ACCENT_COLOR = "#7c3aed";
const ALERT_COLOR = "#dc2626";
const NOW = Date.parse("2026-10-04T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function uid(i: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`;
}

function entry(i: number, overrides: Partial<AccountDeletionReportEntry> = {}): AccountDeletionReportEntry {
  return {
    request_id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(i).padStart(12, "0")}`,
    uid: uid(i),
    email: `user${i}@example.com`,
    requested_at: NOW - 2 * HOUR,
    scheduled_for: NOW + 14 * DAY - 2 * HOUR,
    grace_period_days: 14,
    notified: true,
    hold: null,
    ...overrides,
  };
}

const EMPTY: AccountDeletionDailyReport = {
  pending_total: 0,
  requested_in_window: 0,
  overdue_total: 0,
  not_notified: 0,
  upcoming: [],
  upcoming_total: 0,
  overdue: [],
};

function report(overrides: Partial<AccountDeletionDailyReport>): AccountDeletionDailyReport {
  const merged: AccountDeletionDailyReport = { ...EMPTY, ...overrides };
  return {
    ...merged,
    upcoming_total: overrides.upcoming_total ?? merged.upcoming.length,
    overdue_total: overrides.overdue_total ?? merged.overdue.length,
    pending_total:
      overrides.pending_total ??
      (overrides.upcoming_total ?? merged.upcoming.length) + (overrides.overdue_total ?? merged.overdue.length),
  };
}

function build(r: AccountDeletionDailyReport): ReportSection & { textContent: string } {
  const section = buildAccountDeletionsSection(AUTH_SERVER_URI, ACCENT_COLOR, r);
  if (!section) throw new Error("expected the section");
  return { ...section, textContent: section.text.join("\n") };
}

function headingHtml(color: string, title: string): string {
  return `<h2 style="margin:0;font-size:16px;color:${color};">${title}</h2>`;
}

describe("buildAccountDeletionsSection", () => {
  test("is left out while no deletion is pending", () => {
    expect(buildAccountDeletionsSection(AUTH_SERVER_URI, ACCENT_COLOR, EMPTY)).toBeNull();
  });

  test("lists the upcoming deletions with links, both dates and whether the e-mail went out", () => {
    const { html, textContent } = build(
      report({ requested_in_window: 1, upcoming: [entry(1), entry(2, { notified: false })], not_notified: 1 }),
    );
    expect(html).toContain(`href="${AUTH_SERVER_URI}/admin/users"`);
    expect(html).toContain("All users &rarr;");
    expect(html).toContain(`href="${AUTH_SERVER_URI}/admin/users/${uid(1)}"`);
    expect(html).toContain(`>${uid(2)}</div>`);
    expect(html).toContain("2026-10-04 10:00:00 UTC");
    expect(html).toContain("2026-10-18 10:00:00 UTC");
    expect(html).toContain(`color:#111827;font-size:13px;">Yes</td>`);
    expect(html).toContain(`color:${ALERT_COLOR};font-weight:600;font-size:13px;">No</td>`);
    expect(html).toContain("On schedule");
    expect(html).toContain("Check the mail server: these users have no cancellation link");
    expect(html).not.toContain("Past their deletion date</h3>");
    expect(textContent).toContain(
      `    - user1@example.com — requested 2026-10-04 10:00:00 UTC — deletion date 2026-10-18 10:00:00 UTC — emailed — on schedule — ${AUTH_SERVER_URI}/admin/users/${uid(1)}`,
    );
    expect(textContent).toContain("NOT emailed");
    expect(textContent).toContain("  ! Some users were not emailed their cancellation link: check the mail server.");
  });

  test("shows each hold of the overdue deletions, and the ones the next run deletes", () => {
    const due: number = NOW - 3 * HOUR;
    const { html, textContent } = build(
      report({
        overdue: [
          entry(1, { scheduled_for: due }),
          entry(2, { scheduled_for: due, hold: "account_disabled" }),
          entry(3, { scheduled_for: due, hold: "administrator" }),
          entry(4, { scheduled_for: due, hold: "sole_owner_of_organizations" }),
        ],
      }),
    );
    expect(html).toContain("Past their deletion date</h3>");
    expect(html).toContain("Deleted by the next run");
    expect(html).toContain("Held: the account is disabled");
    expect(html).toContain("Held: platform administrator");
    expect(html).toContain("Another administrator must delete this account.");
    expect(html).toContain("Held: sole owner of an organization with other members");
    expect(html).toContain("No other deletions are scheduled.");
    expect(textContent).toContain(
      `    - user1@example.com — deletion date 2026-10-04 09:00:00 UTC — deleted by the next run — ${AUTH_SERVER_URI}/admin/users/${uid(1)}`,
    );
    expect(textContent).toContain(
      "    - user3@example.com — deletion date 2026-10-04 09:00:00 UTC — HELD: platform administrator. Another administrator must delete this account.",
    );
    expect(textContent).toContain("HELD: the account is disabled.");
    expect(textContent).toContain("HELD: sole owner of an organization with other members.");
    expect(textContent).toContain("  ! Some accounts past their deletion date are held");
    expect(textContent).toContain("  Upcoming deletions:\n    (none)");
  });

  test("flags upcoming deletions that the job will hold", () => {
    const { html, textContent } = build(report({ upcoming: [entry(1, { hold: "administrator" })] }));
    expect(html).toContain("Will be held: platform administrator");
    expect(textContent).toContain("WILL BE HELD: platform administrator.");
  });

  test("uses the alert color only when something needs an administrator", () => {
    const due: number = NOW - HOUR;
    expect(build(report({ upcoming: [entry(1)] })).html).toContain(
      headingHtml(ACCENT_COLOR, "Scheduled account deletions (1)"),
    );
    // Overdue but not held: the next run deletes it.
    expect(build(report({ overdue: [entry(1, { scheduled_for: due })] })).html).toContain(
      headingHtml(ACCENT_COLOR, "Scheduled account deletions (1)"),
    );
    // An upcoming hold is not yet the job's problem.
    expect(build(report({ upcoming: [entry(1, { hold: "administrator" })] })).html).toContain(
      headingHtml(ACCENT_COLOR, "Scheduled account deletions (1)"),
    );
    expect(build(report({ overdue: [entry(1, { scheduled_for: due, hold: "account_disabled" })] })).html).toContain(
      headingHtml(ALERT_COLOR, "Scheduled account deletions (1)"),
    );
    expect(build(report({ upcoming: [entry(1, { notified: false })], not_notified: 1 })).html).toContain(
      headingHtml(ALERT_COLOR, "Scheduled account deletions (1)"),
    );
  });

  test("notes the deletions it does not list", () => {
    const due: number = NOW - HOUR;
    const { html, textContent } = build(
      report({
        overdue: [entry(1, { scheduled_for: due })],
        overdue_total: 4,
        upcoming: [entry(2)],
        upcoming_total: 31,
      }),
    );
    expect(html).toContain("Scheduled account deletions (35)");
    expect(html).toContain("+3 more overdue deletions not listed");
    expect(html).toContain("+30 more upcoming deletions not listed");
    expect(textContent).toContain("    (+3 more overdue deletions not listed)");
    expect(textContent).toContain("    (+30 more upcoming deletions not listed)");
  });

  test("escapes the e-mail addresses it shows", () => {
    const { html, textContent } = build(report({ upcoming: [entry(1, { email: `o'brien&<b>"x"@example.com` })] }));
    expect(html).toContain("o&#39;brien&amp;&lt;b&gt;&quot;x&quot;@example.com");
    expect(html).not.toContain("<b>");
    expect(textContent).toContain(`o'brien&<b>"x"@example.com`);
  });

  test("summarizes the counts in the text version", () => {
    const { textContent, text } = build(
      report({ pending_total: 7, requested_in_window: 2, overdue_total: 1, upcoming_total: 6, not_notified: 0 }),
    );
    expect(text[0]).toBe("Scheduled account deletions (7):");
    expect(text[1]).toBe(`  → All users: ${AUTH_SERVER_URI}/admin/users`);
    expect(textContent).toContain(
      "  7 pending · 2 requested in the last 24 hours · 1 past their deletion date · 0 not yet emailed",
    );
    expect(textContent).not.toContain("  !");
  });
});
