import "server-only";
import type {
  AccountDeletionDailyReport,
  AccountDeletionReportEntry,
} from "@/lib/account-deletion/load-account-deletion-daily-report";
import type { AccountDeletionSkipReason } from "@/lib/account-deletion/types";
import {
  ADMIN_PAGES,
  ALERT_COLOR,
  BORDER_COLOR,
  escapeHtml,
  formatTimestamp,
  headerCellHtml,
  linkHtml,
  moreNotListedHtml,
  MUTED_COLOR,
  pluralize,
  sectionHeadingHtml,
  statTileHtml,
  TEXT_COLOR,
  type ReportSection,
} from "./reportHtmlHelpers";

/** Upcoming and overdue deletions the account deletions section lists at most (each). */
export const DAILY_REPORT_ACCOUNT_DELETIONS_LIST_LIMIT: number = 25;

/** Why the scheduled job leaves a request pending, and what an administrator can do about it. */
const HOLD_LABELS: Record<AccountDeletionSkipReason, { reason: string; action: string }> = {
  account_disabled: {
    reason: "the account is disabled",
    action: "Re-enable the account for the next run to delete it, or delete it yourself.",
  },
  administrator: {
    reason: "platform administrator",
    action: "Another administrator must delete this account.",
  },
  sole_owner_of_organizations: {
    reason: "sole owner of an organization with other members",
    action: "The organization needs another owner first.",
  },
};

const SUMMARY: string =
  "Accounts whose owners scheduled their deletion. The daily job deletes each one once its grace period ends, unless the owner cancels.";

/**
 * The pending self-service account deletions: the ones past their deletion
 * date (with what holds them, so an administrator sees the requests that
 * stay pending until someone acts) and the upcoming ones. Null while no
 * deletion is pending.
 */
export function buildAccountDeletionsSection(
  authServerUri: string,
  accentColor: string,
  report: AccountDeletionDailyReport,
): ReportSection | null {
  if (report.pending_total === 0) {
    return null;
  }
  const usersUrl: string = `${authServerUri}${ADMIN_PAGES.users.path}`;
  const userUrl = (uid: string): string => `${authServerUri}/admin/users/${encodeURIComponent(uid)}`;
  const heldOverdue: boolean = report.overdue.some((entry) => entry.hold !== null);
  const alarming: boolean = heldOverdue || report.not_notified > 0;
  const title: string = `Scheduled account deletions (${report.pending_total.toLocaleString("en-US")})`;
  const moreOverdue: number = Math.max(0, report.overdue_total - report.overdue.length);
  const moreUpcoming: number = Math.max(0, report.upcoming_total - report.upcoming.length);

  const cell = (content: string, style: string = ""): string =>
    `<td style="padding:8px 12px;border-bottom:1px solid ${BORDER_COLOR};${style}">${content}</td>`;
  const accountCell = (entry: AccountDeletionReportEntry): string =>
    cell(
      `${linkHtml(accentColor, userUrl(entry.uid), escapeHtml(entry.email))}<div style="margin-top:2px;font-family:monospace;font-size:12px;color:${MUTED_COLOR};">${escapeHtml(entry.uid)}</div>`,
    );
  const mutedCell = (value: string): string => cell(escapeHtml(value), `color:${MUTED_COLOR};font-size:13px;`);
  const statusCell = (hold: AccountDeletionSkipReason | null, prefix: string, onSchedule: string): string =>
    hold === null
      ? cell(escapeHtml(onSchedule), `color:${MUTED_COLOR};font-size:13px;white-space:nowrap;`)
      : cell(
          `<strong>${escapeHtml(`${prefix}: ${HOLD_LABELS[hold].reason}`)}</strong><div style="margin-top:2px;font-size:12px;">${escapeHtml(HOLD_LABELS[hold].action)}</div>`,
          `color:${ALERT_COLOR};font-size:13px;`,
        );

  const overdueHtml: string = report.overdue_total === 0
    ? ""
    : `
        <h3 style="margin:20px 0 8px;font-size:14px;color:${TEXT_COLOR};">Past their deletion date</h3>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
          <thead>
            <tr>
              ${headerCellHtml("Account", heldOverdue ? ALERT_COLOR : accentColor)}
              ${headerCellHtml("Deletion date", heldOverdue ? ALERT_COLOR : accentColor)}
              ${headerCellHtml("Status", heldOverdue ? ALERT_COLOR : accentColor)}
            </tr>
          </thead>
          <tbody>
${report.overdue
  .map(
    (entry) => `<tr>
  ${accountCell(entry)}
  ${mutedCell(formatTimestamp(entry.scheduled_for))}
  ${statusCell(entry.hold, "Held", "Deleted by the next run")}
</tr>`,
  )
  .join("\n")}
          </tbody>
        </table>${moreNotListedHtml(moreOverdue, "overdue deletion")}`;

  const upcomingHtml: string = report.upcoming_total === 0
    ? `<p style="margin:0;padding:12px;color:${MUTED_COLOR};font-style:italic;">No other deletions are scheduled.</p>`
    : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
          <thead>
            <tr>
              ${headerCellHtml("Account", accentColor)}
              ${headerCellHtml("Requested at", accentColor)}
              ${headerCellHtml("Deletion date", accentColor)}
              ${headerCellHtml("Emailed", accentColor)}
              ${headerCellHtml("Status", accentColor)}
            </tr>
          </thead>
          <tbody>
${report.upcoming
  .map(
    (entry) => `<tr>
  ${accountCell(entry)}
  ${mutedCell(formatTimestamp(entry.requested_at))}
  ${mutedCell(formatTimestamp(entry.scheduled_for))}
  ${entry.notified ? cell("Yes", `color:${TEXT_COLOR};font-size:13px;`) : cell("No", `color:${ALERT_COLOR};font-weight:600;font-size:13px;`)}
  ${statusCell(entry.hold, "Will be held", "On schedule")}
</tr>`,
  )
  .join("\n")}
          </tbody>
        </table>${moreNotListedHtml(moreUpcoming, "upcoming deletion")}`;

  const html = `<tr>
      <td style="padding:8px 32px 24px;">
        ${sectionHeadingHtml(accentColor, title, usersUrl, "All users", alarming ? ALERT_COLOR : accentColor)}
        <p style="margin:0 0 12px;color:${MUTED_COLOR};font-size:13px;">${escapeHtml(SUMMARY)}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:8px 0;">
          <tr>
              ${statTileHtml(report.pending_total, "Pending")}
              ${statTileHtml(report.requested_in_window, "Requested in 24 hours")}
              ${statTileHtml(report.overdue_total, "Past deletion date", report.overdue_total > 0 ? { text: "Deleted by the next run unless held", color: MUTED_COLOR } : null)}
              ${statTileHtml(report.not_notified, "Not yet emailed", report.not_notified > 0 ? { text: "Check the mail server: these users have no cancellation link", color: ALERT_COLOR } : null)}
          </tr>
        </table>${overdueHtml}
        <h3 style="margin:20px 0 8px;font-size:14px;color:${TEXT_COLOR};">Upcoming deletions</h3>
        ${upcomingHtml}
      </td>
    </tr>`;

  const holdText = (hold: AccountDeletionSkipReason, prefix: string): string =>
    `${prefix}: ${HOLD_LABELS[hold].reason}. ${HOLD_LABELS[hold].action}`;
  const text: string[] = [];
  text.push(`${title}:`);
  text.push(`  → All users: ${usersUrl}`);
  text.push(`  ${SUMMARY}`);
  text.push(
    `  ${report.pending_total.toLocaleString("en-US")} pending · ${report.requested_in_window.toLocaleString("en-US")} requested in the last 24 hours · ${report.overdue_total.toLocaleString("en-US")} past their deletion date · ${report.not_notified.toLocaleString("en-US")} not yet emailed`,
  );
  if (heldOverdue) {
    text.push("  ! Some accounts past their deletion date are held: they stay pending until an administrator acts.");
  }
  if (report.not_notified > 0) {
    text.push("  ! Some users were not emailed their cancellation link: check the mail server.");
  }
  if (report.overdue_total > 0) {
    text.push("  Past their deletion date:");
    for (const entry of report.overdue) {
      text.push(
        `    - ${entry.email} — deletion date ${formatTimestamp(entry.scheduled_for)} — ${entry.hold === null ? "deleted by the next run" : holdText(entry.hold, "HELD")} — ${userUrl(entry.uid)}`,
      );
    }
    if (moreOverdue > 0) text.push(`    (+${pluralize(moreOverdue, "more overdue deletion")} not listed)`);
  }
  text.push("  Upcoming deletions:");
  if (report.upcoming_total === 0) {
    text.push("    (none)");
  } else {
    for (const entry of report.upcoming) {
      text.push(
        `    - ${entry.email} — requested ${formatTimestamp(entry.requested_at)} — deletion date ${formatTimestamp(entry.scheduled_for)} — ${entry.notified ? "emailed" : "NOT emailed"} — ${entry.hold === null ? "on schedule" : holdText(entry.hold, "WILL BE HELD")} — ${userUrl(entry.uid)}`,
      );
    }
    if (moreUpcoming > 0) text.push(`    (+${pluralize(moreUpcoming, "more upcoming deletion")} not listed)`);
  }

  return { html, text };
}
