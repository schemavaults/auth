import {
  inviteCodeDefinitionSchema,
  inviteCodeRecordSchema,
  mfaFactorTypeSchema,
} from "@schemavaults/auth-common";
import { z, withOpenApi } from "@schemavaults/openapi-operations";
import { getAllBrandingAssetKeys, type BrandingAssetKey } from "@/lib/auth-db/branding";
import { userDocumentSchema } from "@/lib/auth-db/users";
import { ISSUED_TOKEN_GRANT_TYPES } from "@/lib/auth-db/issued-tokens/issued-tokens-table";
import {
  userEmailLogEmailTypes,
  userEmailLogSources,
  userEmailLogStatuses,
} from "@/lib/auth-db/user-email-log/user-email-log-table";
import { serverTraceOpCategories, serverTraceSchema } from "@/lib/server-trace-schema";
import { isUtcDay } from "@/lib/log-rollups/rollup-logs";

/**
 * Schemas shared by the "admin" domain operations (`src/app/api/admin/**`).
 * Response shapes mirror what the pre-migration handlers returned; the
 * client hooks (`useAllUsersList`, `useBrandingAssets`, `useUserTokens`,
 * `useUserEmailLog`, `useServerTraces`) parse exactly these fields.
 */

/** A user row as the administrator user list returns it. */
export const AdminUserRecord = withOpenApi(userDocumentSchema, "AdminUserRecord", {
  description:
    "A registered user as stored by the auth server (not the OIDC `UserData` shape: there is no `sub`, clients derive it from `uid`).",
});

/** `InviteCodeDefinition` from @schemavaults/auth-common, named for the document. */
export const InviteCodeDefinition = withOpenApi(inviteCodeDefinitionSchema, "InviteCodeDefinition");

/** `InviteCodeRecord` from @schemavaults/auth-common: a stored invite code with its revocation. */
export const InviteCodeRecord = withOpenApi(inviteCodeRecordSchema, "InviteCodeRecord", {
  description:
    "A stored invite code. `revoked_at` / `revoked_by` appear once a platform administrator revoked it; registration refuses a revoked code.",
});

/** The branding asset slots administrators may customize (`favicon`, `icon`, ...). */
export const brandingAssetKeySchema = z
  .enum(getAllBrandingAssetKeys() as [BrandingAssetKey, ...BrandingAssetKey[]])
  .openapi({ description: "Branding asset slot", example: "favicon" });

/** Metadata of one branding asset slot, with or without a custom upload. */
export const BrandingAssetMetadataRecord = z
  .object({
    key: z.string().openapi({ example: "favicon" }),
    label: z.string().openapi({ example: "Favicon" }),
    description: z.string(),
    allowedContentTypes: z.array(z.string()).readonly().openapi({ example: ["image/png", "image/svg+xml"] }),
    maxSizeBytes: z.number().int().openapi({ description: "Upload limit in raw bytes" }),
    recommendedDimensions: z.string().openapi({ example: "32x32 or 48x48" }),
    hasCustomAsset: z.boolean().openapi({ description: "Whether an administrator uploaded a custom asset for this slot" }),
    contentType: z.string().nullable(),
    contentHash: z.string().nullable().openapi({ description: "SHA-256 hex digest of the uploaded bytes (null when using the default)" }),
    sizeBytes: z.number().nullable(),
    updatedAt: z.number().nullable().openapi({ description: "Unix epoch milliseconds" }),
    updatedBy: z.string().nullable().openapi({ description: "uid of the administrator who uploaded it" }),
  })
  .openapi("BrandingAssetMetadataRecord");

/** Result of a successful branding asset upload. */
export const BrandingAssetUploadResult = z
  .object({
    key: z.string().openapi({ example: "favicon" }),
    contentType: z.string().openapi({ example: "image/png" }),
    contentHash: z.string().openapi({ description: "SHA-256 hex digest of the uploaded bytes" }),
    sizeBytes: z.number().int(),
    updatedAt: z.number().openapi({ description: "Unix epoch milliseconds" }),
  })
  .openapi("BrandingAssetUploadResult");

/** A server trace row (`SERVER_TRACES`) with its timestamps normalized to numbers. */
export const AdminServerTrace = withOpenApi(serverTraceSchema, "AdminServerTrace", {
  description: "A timing trace captured by the server; `start_time` / `end_time` are Unix epoch milliseconds.",
});

/** An operation that recorded server traces, with its trace count in the requested window. */
export const AdminServerTraceOperation = z
  .object({
    op_name: z.string().min(1).openapi({ example: "POST /api/auth/login" }),
    op_category: z.enum(serverTraceOpCategories),
    count: z.number().int().nonnegative().openapi({ description: "Traces recorded for the operation in the window" }),
    last_seen: z.number().nonnegative().openapi({ description: "Start of the operation's most recent trace (Unix epoch milliseconds)" }),
  })
  .openapi("AdminServerTraceOperation");

/** The `since` filter of the server trace endpoints, as the query string carries it. */
export const serverTraceSinceParamSchema = z
  .string()
  .min(1)
  .pipe(z.coerce.number<string>().int().nonnegative())
  .openapi({
    description: "Only traces that started at or after this instant (a non-negative integer Unix epoch in milliseconds).",
    example: "1735689600000",
  });

export const issuedTokenTypeSchema = z
  .enum(["access", "refresh"])
  .openapi({ description: "Kind of issued token" });

/**
 * Unix epoch milliseconds stored in a Postgres BIGINT column: the database
 * driver serializes 64-bit integers as decimal strings, so clients must
 * accept either representation.
 */
const epochMillisecondsColumn = z
  .union([z.number(), z.string()])
  .openapi({ description: "Unix epoch milliseconds (a number, or its decimal string form from the database driver)", example: 1735689600000 });

/** A row of the `ISSUED_TOKENS` audit table. */
export const AdminIssuedToken = z
  .object({
    jti: z.string().openapi({ description: "Token id (`jti` claim)" }),
    uid: z.string(),
    token_type: issuedTokenTypeSchema,
    client_app_id: z.string(),
    audience: z.string().openapi({ description: "API server id or resource URL the token was minted for" }),
    grant_type: z.enum(ISSUED_TOKEN_GRANT_TYPES).openapi({
      description: "The grant that minted the token (`token_exchange`: an RFC 8693 delegated token; `device_code`: the RFC 8628 device authorization grant)",
    }),
    issued_at: epochMillisecondsColumn,
    expires_at: epochMillisecondsColumn,
    refresh_jti: z
      .string()
      .nullable()
      .openapi({ description: "For access tokens: the jti of the refresh token minted in the same grant; null otherwise" }),
    session_id: z
      .string()
      .nullable()
      .optional()
      .openapi({
        description:
          "The session the token belongs to: the jti of the first refresh token of its rotation chain, shared by every token issued in the session. Signing out or revoking any of its refresh tokens revokes them all; null for tokens of no session",
      }),
  })
  .openapi("AdminIssuedToken");

/** A row of the `USER_EMAIL_LOG` table: one attempt to e-mail a user a verification or password reset link, or an MFA security alert. */
export const AdminUserEmailLogEntry = z
  .object({
    email_log_id: z.string(),
    uid: z.string(),
    email_type: z.enum(userEmailLogEmailTypes).openapi({ description: "Which e-mail was sent" }),
    source: z.enum(userEmailLogSources).openapi({
      description:
        "What triggered it: the verification e-mail sent at sign-up, something the user did (a request, or an MFA change for the MFA alerts), or an administrator's action (a verification resend, an MFA reset)",
    }),
    recipient: z.string().openapi({ description: "Address the e-mail was sent to, as it was at the time" }),
    status: z.enum(userEmailLogStatuses).openapi({ description: "Whether the mail server accepted the e-mail" }),
    failure_reason: z.string().nullable().openapi({ description: "Why a failed attempt failed; null for sent e-mails" }),
    requested_by: z
      .string()
      .nullable()
      .openapi({ description: "uid of the administrator behind an `admin_request` (resend or MFA reset); null otherwise" }),
    requested_by_email: z
      .string()
      .nullable()
      .openapi({ description: "Current e-mail address of the `requested_by` administrator (null if none, or their account was deleted)" }),
    created_at: z.number().openapi({ description: "Unix epoch milliseconds" }),
  })
  .openapi("AdminUserEmailLogEntry");

/** The verified MFA factor kinds of a user, as the admin MFA endpoint lists them. */
export const adminMfaFactorTypesSchema = z.array(mfaFactorTypeSchema).readonly();

/** Body of a successful daily admin report run. */
export const DailyAdminReportResult = z
  .object({
    ok: z.literal(true),
    users_count: z.number().int(),
    organizations_count: z.number().int(),
    errors_count: z.number().int(),
    active_users_count: z
      .number()
      .int()
      .openapi({ description: "Users with any activity (a sign-in or an issued token) during the window" }),
    top_most_active_users_count: z
      .number()
      .int()
      .openapi({ description: "Most active users the report lists (at most 10 of `active_users_count`)" }),
    active_apps_count: z
      .number()
      .int()
      .openapi({ description: "Applications that issued a token (access or refresh) during the window" }),
    top_most_popular_apps_count: z
      .number()
      .int()
      .openapi({ description: "Most popular applications the report lists (at most 10 of `active_apps_count`)" }),
    active_apis_count: z
      .number()
      .int()
      .openapi({ description: "API servers (token audiences) that received a token during the window" }),
    top_most_popular_apis_count: z
      .number()
      .int()
      .openapi({ description: "Most popular APIs the report lists (at most 10 of `active_apis_count`)" }),
    client_errors_count: z.number().int().openapi({ description: "Client error reports received during the window" }),
    client_error_groups_count: z
      .number()
      .int()
      .openapi({ description: "Distinct client error groups (fingerprints) among those reports" }),
    organization_mfa_removals_count: z
      .number()
      .int()
      .openapi({ description: "Members the organization MFA enforcement removed from organizations during the window" }),
    account_deletions_pending_count: z
      .number()
      .int()
      .openapi({ description: "Self-service account deletions pending when the report was built (due or not)" }),
    window_start: z.iso.datetime().openapi({ description: "Start of the 24h reporting window" }),
    window_end: z.iso.datetime().openapi({ description: "End of the 24h reporting window (now)" }),
  })
  .openapi("DailyAdminReportResult");

/** Body of a failed daily admin report run (note: `ok`, not `success`). */
export const DailyAdminReportFailure = z
  .object({ ok: z.literal(false), message: z.string() })
  .openapi("DailyAdminReportFailure");

/** What a run of the log retention job did to one log. */
export const LogRetentionPurge = z
  .object({
    retention_days: z.number().int().nonnegative().openapi({
      description: "The log's retention setting, in days (0: retention is off and nothing is deleted)",
    }),
    deleted: z.number().int().nonnegative().openapi({ description: "Rows of the log deleted by this run" }),
    cutoff: z.number().int().nonnegative().nullable().openapi({
      description: "Rows created before this instant (Unix epoch milliseconds) were deleted; null when retention is off",
    }),
  })
  .openapi("LogRetentionPurge");

/** Body of a successful run of the log retention job (`/api/admin/logs/purge-expired`). */
export const ExpiredLogsPurgeResult = z
  .object({
    success: z.literal(true),
    message: z.string(),
    data: z
      .object({
        audit_events: LogRetentionPurge,
        server_errors: LogRetentionPurge,
        user_email_log: LogRetentionPurge,
      })
      .openapi({
        description:
          "Per log: `audit_events` (the audit logs, `audit_events_retention_days`), `server_errors` (the captured server errors of `/admin/errors`, `server_errors_retention_days`) and `user_email_log` (the e-mails sent to users, `user_email_log_retention_days`)",
      }),
  })
  .openapi("ExpiredLogsPurgeResult");

const rollupLogSchema = z.enum(["audit_events", "server_errors", "user_email_log", "client_errors"]).openapi({
  description:
    "A rolled-up log: `audit_events` (the audit logs), `server_errors` (the captured server errors), `user_email_log` (the e-mails sent to users) or `client_errors` (the errors client applications reported)",
});

const utcDaySchema = z.string().refine(isUtcDay, { message: "Must be a UTC day, YYYY-MM-DD" }).openapi({
  description: "A UTC day, `YYYY-MM-DD`",
  example: "2026-12-01",
});

/** What a run of the log roll-up job did to one log. */
export const LogRollUpSummary = z
  .object({
    days: z.number().int().nonnegative().openapi({ description: "Days rolled up by this run" }),
    rows_read: z.number().int().nonnegative().openapi({ description: "Log rows counted by this run" }),
    first_day: utcDaySchema.nullable().openapi({ description: "First day rolled up by this run; null when none was" }),
    last_day: utcDaySchema.nullable().openapi({ description: "Last day rolled up by this run; null when none was" }),
    more_pending: z.boolean().openapi({
      description: "Whether finished days were left for the next run (at most 90 days of each log are rolled up per run)",
    }),
  })
  .openapi("LogRollUpSummary");

/** What a run of the log roll-up job pushed to the sync URL. */
export const LogRollupSyncSummary = z
  .object({
    skipped: z.enum(["no_sync_url", "invalid_sync_url", "missing_secret"]).nullable().openapi({
      description:
        "Why nothing was pushed: `no_sync_url` (`log_rollup_sync_url` is empty), `invalid_sync_url`, or `missing_secret` (PRIVATE_LOG_ROLLUP_SYNC_SECRET is unset or shorter than 32 characters); null when the push ran",
    }),
    pushed: z.number().int().nonnegative().openapi({ description: "Days pushed and accepted" }),
    failed: z
      .object({ log: z.string(), day: z.string(), error: z.string() })
      .nullable()
      .openapi({ description: "The day the push stopped at, and why; it is pushed again by the next run" }),
    more_pending: z.boolean().openapi({ description: "Whether days not pushed yet were left for the next run" }),
  })
  .openapi("LogRollupSyncSummary");

/** Body of a successful run of the log roll-up job (`/api/admin/logs/roll-up`). */
export const LogRollUpResult = z
  .object({
    success: z.literal(true),
    message: z.string(),
    data: z.object({
      enabled: z.boolean().openapi({ description: "`log_rollups_enabled`; when false nothing was rolled up or pushed" }),
      min_group_size: z.number().int().openapi({ description: "`log_rollup_min_group_size` the days were rolled up with" }),
      logs: z.object({
        audit_events: LogRollUpSummary,
        server_errors: LogRollUpSummary,
        user_email_log: LogRollUpSummary,
        client_errors: LogRollUpSummary,
      }),
      sync: LogRollupSyncSummary,
    }),
  })
  .openapi("LogRollUpResult");

/** One row of a day's anonymized counts. */
export const LogRollupRow = z
  .object({
    dimensions: z.record(z.string(), z.union([z.string(), z.boolean(), z.null()])).openapi({
      description:
        "What the row counts (an event type, a browser, a route pattern...). `*` marks a detail hidden because the group was smaller than the minimum group size; a row whose every value is `*` holds the day's remainder.",
    }),
    events: z.number().int().positive().openapi({ description: "Log rows in the group" }),
    people: z.number().int().nonnegative().nullable().openapi({
      description:
        "Distinct people (accounts, else addresses) in the group; null when fewer than the minimum group size (only on the remainder row)",
    }),
  })
  .openapi("LogRollupRow");

/** One rolled-up (log, day). */
export const LogRollupDay = z
  .object({
    log: rollupLogSchema,
    day: utcDaySchema,
    rolled_up_at: z.number().int().openapi({ description: "When the day was rolled up (Unix epoch milliseconds)" }),
    min_group_size: z.number().int(),
    rows_read: z.number().int().nonnegative().openapi({ description: "Log rows counted (the sum of `rows[].events`)" }),
    synced_at: z.number().int().nullable().openapi({ description: "When the day was pushed to the sync URL; null when not yet" }),
    rows: z.array(LogRollupRow),
  })
  .openapi("LogRollupDay");

/** Query of `GET /api/admin/logs/rollups`. */
export const logRollupsQuerySchema = z.object({
  from: utcDaySchema.openapi({ description: "First UTC day, `YYYY-MM-DD` (inclusive)" }),
  to: utcDaySchema.openapi({ description: "Last UTC day, `YYYY-MM-DD` (inclusive); at most 366 days after `from`" }),
  log: rollupLogSchema.optional(),
});
