import "server-only";

/**
 * Markup, colors and admin console links the daily admin report's sections share.
 */

/**
 * Errors and warnings stay red whatever the deployment's theme colors: the
 * color marks a status, not the brand.
 */
export const ALERT_COLOR = "#dc2626";
export const TEXT_COLOR = "#111827";
export const MUTED_COLOR = "#6b7280";
export const BORDER_COLOR = "#e5e7eb";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

/** Admin console pages the report links to, in the order of the footer's quick links. */
export const ADMIN_PAGES = {
  dashboard: { path: "/admin", label: "Dashboard" },
  users: { path: "/admin/users", label: "Users" },
  organizations: { path: "/admin/organizations", label: "Organizations" },
  apps: { path: "/admin/apps", label: "Applications" },
  apis: { path: "/admin/apis", label: "APIs" },
  errors: { path: "/admin/errors", label: "Server errors" },
  client_errors: { path: "/admin/client-errors", label: "Client errors" },
  traces: { path: "/admin/traces", label: "Traces" },
  settings: { path: "/admin/settings", label: "Settings" },
} as const satisfies Record<string, { path: string; label: string }>;

export type AdminPage = keyof typeof ADMIN_PAGES;

/** A link to `href` in the accent color; `labelHtml` must already be escaped. */
export function linkHtml(accentColor: string, href: string, labelHtml: string, style: string = ""): string {
  return `<a href="${escapeHtml(href)}" style="color:${accentColor};text-decoration:none;${style}">${labelHtml}</a>`;
}

/** A section heading (in `color`) with a link to the admin page holding the full picture. */
export function sectionHeadingHtml(
  accentColor: string,
  title: string,
  href: string,
  linkLabel: string,
  color: string = accentColor,
): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;">
          <tr>
            <td align="left" valign="bottom"><h2 style="margin:0;font-size:16px;color:${color};">${escapeHtml(title)}</h2></td>
            <td align="right" valign="bottom" style="padding-left:12px;white-space:nowrap;">${linkHtml(accentColor, href, `${escapeHtml(linkLabel)} &rarr;`, "font-size:13px;")}</td>
          </tr>
        </table>`;
}

export function headerCellHtml(label: string, color: string, align: "left" | "right" = "left"): string {
  return `<th align="${align}" style="padding:8px 12px;border-bottom:2px solid ${color};color:${TEXT_COLOR};font-size:12px;text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(label)}</th>`;
}

/** `1 report`, `1,284 reports`. */
export function pluralize(count: number, singular: string, plural: string = `${singular}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? singular : plural}`;
}

/** `+3 more removals not listed`, under a table that lists only part of its rows (empty when it lists them all). */
export function moreNotListedHtml(count: number, singular: string): string {
  return count > 0
    ? `\n        <p style="margin:8px 0 0;font-size:12px;color:${MUTED_COLOR};">+${escapeHtml(pluralize(count, `more ${singular}`))} not listed</p>`
    : "";
}

export function statTileHtml(value: number, label: string, note: { text: string; color: string } | null = null): string {
  const noteHtml: string = note
    ? `\n                <div style="margin-top:6px;font-size:12px;color:${note.color};">${escapeHtml(note.text)}</div>`
    : "";
  return `<td width="25%" valign="top" style="padding:12px;background:#f9fafb;border:1px solid ${BORDER_COLOR};border-radius:6px;">
                <div style="font-size:22px;font-weight:700;color:${TEXT_COLOR};">${value.toLocaleString("en-US")}</div>
                <div style="margin-top:2px;font-size:11px;color:${MUTED_COLOR};text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(label)}</div>${noteHtml}
              </td>`;
}

export interface ReportSection {
  html: string;
  text: readonly string[];
}
