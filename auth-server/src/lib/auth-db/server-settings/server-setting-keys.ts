import { z } from "zod";
import type { ServerSettingValueType } from "./server-settings-table";
import { apiServerIdSchema } from "@schemavaults/app-definitions";
import { MIN_GROUP_SIZE_CEILING, MIN_GROUP_SIZE_FLOOR } from "@/lib/log-rollups/aggregate-rollup";
import { isUsableSyncUrl } from "@/lib/log-rollups/sync-url";

/**
 * Built-in domain of service-account emails: `.invalid` is reserved by
 * RFC 2606 / RFC 6761, so it never resolves, can never receive mail, and
 * can never be owned by anyone. Always treated as reserved for service
 * accounts, even when an admin configures a different domain.
 */
export const DEFAULT_SERVICE_ACCOUNT_EMAIL_DOMAIN =
  "service-accounts.invalid" as const;

/**
 * A bare, lowercase DNS hostname (RFC 1123 labels joined by dots, at
 * least two labels) — no scheme, path, port, `@`, or trailing dot. This
 * is what goes to the right of the `@` in a service account's email.
 */
export const serviceAccountEmailDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
    "Must be a bare DNS hostname such as service-accounts.example.com",
  );

/**
 * Registry of all known server setting keys with their types and defaults.
 * Add new settings here to maintain type safety across the codebase.
 */
export const SERVER_SETTING_DEFINITIONS = {
  invite_code_required: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description: "Whether users must provide an invite code to register",
  },
  private_beta_mode: {
    valueType: "boolean" as const,
    defaultValue: false,
    schema: z.boolean(),
    description: "Whether the server is running in private beta mode",
  },
  admin_only_organization_creation: {
    valueType: "boolean" as const,
    defaultValue: false,
    schema: z.boolean(),
    description:
      "Whether only admins can create new organizations. When false, any non-disabled user can create organizations.",
  },
  require_email_verification_for_third_party_apps: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description:
      "Whether users must verify their email address before the auth server hands them off to a third-party client application (OAuth2 / OIDC authorization code flows). While on, login, registration and the authorize bridge park unverified accounts on the 'verify your email to continue' page instead of redirecting them to the requesting app. The auth server's own account pages stay accessible to unverified accounts either way.",
  },
  allow_user_owned_resource_creation: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description:
      "Whether non-admin users may create client applications and API servers owned directly by their own account (outside of any organization). Admins can always create them.",
  },
  allow_dynamic_client_registration: {
    valueType: "boolean" as const,
    defaultValue: false,
    schema: z.boolean(),
    description:
      "Whether anonymous OAuth 2.0 Dynamic Client Registration (RFC 7591) is enabled at POST /api/oidc/register, e.g. for MCP clients. Registered clients have no owner and are managed by administrators only; the discovery document advertises registration_endpoint only while this is on.",
  },
  require_api_server_domain_verification: {
    valueType: "boolean" as const,
    defaultValue: false,
    schema: z.boolean(),
    description:
      "Whether RFC 8707 resource URLs resolve to API servers only through domains whose ownership was verified (DNS TXT record or administrator attestation). A verified domain always takes precedence over other API servers' unverified registrations of it. While off (the default, for the transition to domain verification), a resource URL that matches no verified domain still resolves through unverified registrations as before, so existing integrations keep working. Turn it on once API server owners have verified their domains: unverified registrations then never resolve, so nobody can claim another tenant's domain.",
  },
  dynamic_client_registration_allow_localhost_redirect_uris: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description:
      "Whether dynamic client registration accepts http://localhost redirect URIs (matched port-exactly). The loopback IP literals http://127.0.0.1 and http://[::1] (RFC 8252 §7.3, any port) and https URIs are always accepted.",
  },
  dynamic_client_registration_allow_custom_scheme_redirect_uris: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description:
      "Whether dynamic client registration accepts private-use URI scheme redirect URIs such as com.example.app:/callback or vscode://... (RFC 8252 §7.1) for native clients.",
  },
  mail_server_configured: {
    valueType: "boolean" as const,
    defaultValue: false,
    schema: z.boolean(),
    description: "Whether a @schemavaults/mail-server has been configured for sending mail."
  },
  mail_server_api_id: {
    valueType: "string" as const,
    defaultValue: "schemavaults-mail",
    schema: apiServerIdSchema,
    description: "API server ID of a @schemavaults/mail-server instance for sending mail."
  },
  spoofed_superuser_email: {
    valueType: "string" as const,
    defaultValue: "admin@schemavaults.com",
    schema: z.email(),
    description:
      "Email address embedded as the identity claim in internally-minted (spoofed) superuser access tokens, e.g. the token the auth server uses to authorize with the mail-server.",
  },
  service_account_email_domain: {
    valueType: "string" as const,
    defaultValue: DEFAULT_SERVICE_ACCOUNT_EMAIL_DOMAIN,
    schema: serviceAccountEmailDomainSchema,
    description:
      "Domain of the synthetic email addresses given to client applications' service accounts (the subjects of OAuth2 client_credentials tokens), e.g. service-accounts.auth.example.com. Nobody can register an account under this domain (nor under the built-in default, service-accounts.invalid). Use a domain you control, or leave the reserved .invalid default, which can never receive mail.",
  },
  accept_client_error_reports: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description:
      "Whether the auth server stores the error reports client applications send to POST /api/client-errors/{client_app_id} (the auth client SDK reports its own failures unless an app sets disable_telemetry). While off, reports are refused with 403 and the SDK stops sending them; reports already stored stay browsable on /admin/client-errors.",
  },
  client_error_reports_max_storage_mb: {
    valueType: "number" as const,
    defaultValue: 100,
    schema: z.number().int().min(1).max(1_000_000),
    description:
      "Most storage, in megabytes, that client error reports may take up (the size of their contents). Once reached, new reports are refused with 503 until reports are deleted (on /admin/client-errors, or by the retention period) or the limit is raised.",
  },
  client_error_reports_retention_days: {
    valueType: "number" as const,
    defaultValue: 30,
    schema: z.number().int().min(0).max(3650),
    description:
      "How many days client error reports are kept; older reports are deleted automatically by the daily scheduled job (GET /api/admin/client-errors/purge-expired) and, at most once an hour, while reports arrive or the dashboard is open. 0 keeps reports until an administrator deletes them.",
  },
  audit_events_retention_days: {
    valueType: "number" as const,
    defaultValue: 180,
    schema: z.number().int().min(0).max(3650),
    description:
      "How many days audit log events are kept (the security events users see on /account/audit-log and organization owners on their organization's audit log, with the request's IP address and user agent and the e-mail addresses involved). Older events are deleted automatically by the daily scheduled job (GET /api/admin/logs/purge-expired). 0 keeps events indefinitely (a deleted user's own events still go with their account).",
  },
  server_errors_retention_days: {
    valueType: "number" as const,
    defaultValue: 180,
    schema: z.number().int().min(0).max(3650),
    description:
      "How many days captured server errors are kept (the ERRORS table browsed on /admin/errors, whose rows can name the signed-in user and the request's details). Older errors are deleted automatically by the daily scheduled job (GET /api/admin/logs/purge-expired). 0 keeps errors until an administrator deletes them.",
  },
  user_email_log_retention_days: {
    valueType: "number" as const,
    defaultValue: 180,
    schema: z.number().int().min(0).max(3650),
    description:
      "How many days the e-mail log is kept (the verification, password reset, MFA alert and account deletion e-mails sent to each user, with the recipient address, shown as the Email Log on /admin/users/[uid]). Older entries are deleted automatically by the daily scheduled job (GET /api/admin/logs/purge-expired). 0 keeps entries until their user is deleted.",
  },
  allow_account_self_deletion: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description:
      "Whether users may schedule the deletion of their own account on /account/deletion (POST /api/me/account-deletion). While off, scheduling is refused with 403; deletions already scheduled still happen when their grace period ends and can still be cancelled.",
  },
  account_deletion_grace_period_days: {
    valueType: "number" as const,
    defaultValue: 14,
    schema: z.number().int().min(1).max(90),
    description:
      "How many days pass between a user scheduling the deletion of their account and the daily scheduled job (GET /api/admin/account-deletions/process-due) deleting it. During the grace period the account stays usable and the deletion can be cancelled, signed in or with the e-mailed link. Applies to new requests; pending ones keep the grace period they were made with.",
  },
  log_rollups_enabled: {
    valueType: "boolean" as const,
    defaultValue: true,
    schema: z.boolean(),
    description:
      "Whether the daily scheduled job (GET /api/admin/logs/roll-up) keeps anonymized daily counts of the audit log, server errors, e-mail log and client errors (LOG_ROLLUPS, exported at GET /api/admin/logs/rollups). The counts name no user, e-mail or IP address, and any group of fewer people than log_rollup_min_group_size is merged into a coarser one. They are kept after the logs themselves are purged. While on, the log purge job counts any day it is about to delete first.",
  },
  log_rollup_min_group_size: {
    valueType: "number" as const,
    defaultValue: 5,
    schema: z.number().int().min(MIN_GROUP_SIZE_FLOOR).max(MIN_GROUP_SIZE_CEILING),
    description:
      "The fewest distinct people a row of the anonymized daily log counts may describe. A smaller group loses its finer details (browser, app, route and the like) and is merged with others; what is still too small is counted only in the day's total. Applies to days rolled up from now on.",
  },
  log_rollup_sync_url: {
    valueType: "string" as const,
    defaultValue: "",
    schema: z.string().refine((value) => value === "" || isUsableSyncUrl(value), {
      message: "Must be empty or an https URL without a user name or password",
    }),
    description:
      "Where the daily roll-up job (GET /api/admin/logs/roll-up) pushes each day's anonymized log counts, as a signed JSON POST (https only). Empty turns the push off. The push also needs the PRIVATE_LOG_ROLLUP_SYNC_SECRET environment variable (at least 32 characters), which signs each request.",
  },
} as const satisfies Record<
  string,
  {
    valueType: ServerSettingValueType;
    defaultValue: unknown;
    schema: z.ZodType;
    description: string;
  }
>;

/**
 * Union type of all valid server setting keys
 */
export type ServerSettingKey = keyof typeof SERVER_SETTING_DEFINITIONS;

/**
 * Map of setting keys to their value types
 */
export type ServerSettingValueTypes = {
  [K in ServerSettingKey]: z.infer<
    (typeof SERVER_SETTING_DEFINITIONS)[K]["schema"]
  >;
};

/**
 * Type-safe helper to get the default value for a setting
 */
export function getDefaultValue<K extends ServerSettingKey>(
  key: K
): ServerSettingValueTypes[K] {
  return SERVER_SETTING_DEFINITIONS[key]
    .defaultValue as ServerSettingValueTypes[K];
}

/**
 * Type-safe helper to get the schema for a setting
 */
export function getSettingSchema<K extends ServerSettingKey>(
  key: K
) {
  return SERVER_SETTING_DEFINITIONS[key].schema;
}

/**
 * Type-safe helper to get the value type for a setting
 */
export function getSettingValueType<K extends ServerSettingKey>(
  key: K
): ServerSettingValueType {
  return SERVER_SETTING_DEFINITIONS[key].valueType;
}

/**
 * Check if a key is a valid server setting key
 */
export function isValidServerSettingKey(key: string): key is ServerSettingKey {
  return key in SERVER_SETTING_DEFINITIONS;
}

/**
 * Get all known setting keys
 */
export function getAllSettingKeys(): readonly ServerSettingKey[] {
  return Object.keys(SERVER_SETTING_DEFINITIONS) as ServerSettingKey[];
}
