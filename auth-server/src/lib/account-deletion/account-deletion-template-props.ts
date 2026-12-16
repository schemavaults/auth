/**
 * The `account-deletion-scheduled` template props of the e-mail sent when
 * a user schedules the deletion of their account (and when the scheduled
 * job retries it). Pure, so the props can be tested without a mail server.
 */

import { normalizeClientIp } from "@/lib/audit-log/client-ip";
import { getAccountDeletionDaysRemaining } from "./policy";
import { CANCEL_ACCOUNT_DELETION_PAGE_PATH, type AccountDeletionImpact } from "./types";

export const ACCOUNT_DELETION_SCHEDULED_TEMPLATE_ID = "account-deletion-scheduled" as const;

export const ACCOUNT_DELETION_LEGAL_RETENTION_NOTE =
  "Your user ID is kept, without any personal data, so that it can never be assigned to another account. Applications you signed in to may hold their own copy of your data.";

export interface AccountDeletionDeletedItem {
  label: string;
  detail?: string;
}

export interface AccountDeletionScheduledTemplateProps {
  cancelDeletionUrl: string;
  deletionDate: string;
  recipientName?: string;
  accountEmail: string;
  requestId: string;
  requestedAt: string;
  requestedByEmail: string;
  requestedByIpAddress?: string;
  gracePeriodDays: number;
  daysRemaining: number;
  deletedItems: AccountDeletionDeletedItem[];
  legalRetentionNote: string;
  productName: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** A UTC date as the e-mail shows it, e.g. "Dec 29, 2026 14:05 UTC". */
export function formatAccountDeletionEmailDate(epoch_ms: number): string {
  const date = new Date(epoch_ms);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

/** How the e-mail greets the user: their display name, first name, or nothing (the template's own greeting). */
export function getAccountDeletionRecipientName(user: {
  display_name?: string | null;
  first_name?: string | null;
}): string | undefined {
  for (const candidate of [user.display_name, user.first_name]) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return undefined;
}

export function getAccountDeletionScheduledSubject(product_name: string): string {
  return `Your ${product_name} account is scheduled for deletion`;
}

function plural(count: number, one: string, many: string = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The "what will be deleted" list of the e-mail, from the impact summary. */
export function buildAccountDeletionDeletedItems(impact: AccountDeletionImpact): AccountDeletionDeletedItem[] {
  const items: AccountDeletionDeletedItem[] = [
    { label: "Sign-in credentials", detail: "Your password, MFA factors, passkeys and recovery codes" },
    {
      label: "Third-party access",
      detail: "Your app authorizations and consents, and every session and token issued to you",
    },
  ];
  if (impact.organization_memberships_removed > 0) {
    items.push({
      label: "Organization memberships",
      detail: plural(impact.organization_memberships_removed, "organization"),
    });
  }
  if (impact.organizations_deleted.length > 0) {
    items.push({
      label: "Organizations you are the only member of",
      detail: `${plural(impact.organizations_deleted.length, "organization")}, with ${impact.organizations_deleted.length === 1 ? "its" : "their"} applications and API servers`,
    });
  }
  if (impact.owned_apps_deleted > 0 || impact.owned_api_servers_deleted > 0) {
    items.push({
      label: "Applications and API servers you own",
      detail: `${plural(impact.owned_apps_deleted, "application")} and ${plural(impact.owned_api_servers_deleted, "API server")}`,
    });
  }
  return items;
}

export interface BuildAccountDeletionScheduledTemplatePropsInput {
  auth_server_url: string;
  /** The raw cancellation token (only its digest is stored). */
  cancel_token: string;
  request: { request_id: string; requested_at: number; scheduled_for: number; grace_period_days: number };
  account_email: string;
  recipient_name?: string;
  /** The address the request came from, as `extractClientIp()` read it; absent on the job's retries. */
  requested_by_ip_address?: string | null;
  impact: AccountDeletionImpact;
  product_name: string;
  /** When the e-mail is sent (Unix epoch milliseconds). */
  now: number;
}

export function buildAccountDeletionScheduledTemplateProps({
  auth_server_url,
  cancel_token,
  request,
  account_email,
  recipient_name,
  requested_by_ip_address,
  impact,
  product_name,
  now,
}: BuildAccountDeletionScheduledTemplatePropsInput): AccountDeletionScheduledTemplateProps {
  const ip_address: string | null = normalizeClientIp(requested_by_ip_address);
  return {
    cancelDeletionUrl: `${auth_server_url}${CANCEL_ACCOUNT_DELETION_PAGE_PATH}?token=${encodeURIComponent(cancel_token)}`,
    deletionDate: formatAccountDeletionEmailDate(request.scheduled_for),
    ...(recipient_name ? { recipientName: recipient_name } : {}),
    accountEmail: account_email,
    requestId: request.request_id,
    requestedAt: formatAccountDeletionEmailDate(request.requested_at),
    requestedByEmail: account_email,
    ...(ip_address ? { requestedByIpAddress: ip_address } : {}),
    gracePeriodDays: request.grace_period_days,
    daysRemaining: getAccountDeletionDaysRemaining(request.scheduled_for, now),
    deletedItems: buildAccountDeletionDeletedItems(impact),
    legalRetentionNote: ACCOUNT_DELETION_LEGAL_RETENTION_NOTE,
    productName: product_name,
  };
}
