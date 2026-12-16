import "server-only";
import { NextResponse } from "next/server";
import {
  getAppEnvironment,
  getAuthServerUrl,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import type ServerlessDatabase from "@/lib/auth-db/serverless-database";
import {
  listTopMostActiveUsersSince,
  listUsersCreatedSince,
} from "@/lib/auth-db/users";
import { listErrorsCreatedSince } from "@/lib/auth-db/errors";
import { listOrganizationsCreatedSince } from "@/lib/auth-db/organizations";
import { listTopMostPopularAppsSince, resolveAppNames } from "@/lib/auth-db/apps";
import { listTopMostPopularApisSince } from "@/lib/auth-db/apis";
import { getClientErrorStats } from "@/lib/auth-db/client-errors";
import { loadClientErrorStorageStatus } from "@/lib/client-errors/intake-policy";
import sendEmailViaMailServer from "@/lib/mail/send-email-via-mail-server";
import captureServerException from "@/lib/captureServerException";
import { loadOrganizationMfaDailyReport } from "@/lib/auth-db/organization-mfa-requirements";
import { loadAccountDeletionDailyReport } from "@/lib/account-deletion/load-account-deletion-daily-report";
import {
  buildDailyAdminReport,
  DAILY_REPORT_CLIENT_ERROR_TOP_N,
  DAILY_REPORT_ORGANIZATION_MFA_LIST_LIMIT,
  DAILY_REPORT_ORGANIZATION_MFA_UPCOMING_HOURS,
} from "./buildReportHtml";
import { DAILY_REPORT_ACCOUNT_DELETIONS_LIST_LIMIT } from "./buildAccountDeletionsSection";
import type { RedisCache } from "@/lib/redis";
import getAuthServerFriendlyName from "@/lib/config/auth-server-friendly-name";
import getAuthServerEmailAccentColor from "@/lib/config/email-accent-color";
import getAuthServerAppId from "@/lib/config/auth-server-app-id";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
/** Rows the most-active users, popular applications and popular APIs tables list at most. */
const DAILY_REPORT_TOP_N = 10;
const ADMIN_MAILING_LIST_ID = "00000000-0000-0000-0000-000000000000";
const OP_NAME = "send-daily-admin-report";
const ROUTE = "/api/admin/send-daily-report";

interface SendDailyReportDeps {
  dbh: ServerlessDatabase;
  redis: RedisCache;
  uid?: string;
}

export async function sendDailyReportHandler({
  dbh,
  redis,
  uid,
}: SendDailyReportDeps): Promise<NextResponse> {
  try {
    const windowEnd = new Date();
    const windowStart = new Date(windowEnd.getTime() - TWENTY_FOUR_HOURS_MS);

    const [
      newUsers,
      newOrganizations,
      newErrors,
      mostActiveUsers,
      mostPopularApps,
      mostPopularApis,
      clientErrorStats,
      clientErrorStorage,
      organizationMfa,
      accountDeletions,
    ] = await Promise.all([
      listUsersCreatedSince(dbh.db, windowStart.getTime()),
      listOrganizationsCreatedSince(dbh.db, windowStart.getTime()),
      listErrorsCreatedSince(dbh.db, windowStart.getTime()),
      listTopMostActiveUsersSince(dbh.db, windowStart.getTime(), DAILY_REPORT_TOP_N),
      listTopMostPopularAppsSince(dbh.db, windowStart.getTime(), DAILY_REPORT_TOP_N),
      listTopMostPopularApisSince(dbh.db, windowStart.getTime(), DAILY_REPORT_TOP_N),
      getClientErrorStats(dbh.db, { since_ms: windowStart.getTime() }, windowEnd.getTime()),
      loadClientErrorStorageStatus(dbh.db, redis.client),
      loadOrganizationMfaDailyReport(dbh.db, {
        since: windowStart.getTime(),
        now: windowEnd.getTime(),
        upcoming_until: windowEnd.getTime() + DAILY_REPORT_ORGANIZATION_MFA_UPCOMING_HOURS * 60 * 60 * 1000,
        list_limit: DAILY_REPORT_ORGANIZATION_MFA_LIST_LIMIT,
      }),
      loadAccountDeletionDailyReport(dbh.db, {
        since: windowStart.getTime(),
        now: windowEnd.getTime(),
        list_limit: DAILY_REPORT_ACCOUNT_DELETIONS_LIST_LIMIT,
      }),
    ]);
    // Client error reports only carry the app id; name the apps the report lists.
    const clientErrorAppNames = await resolveAppNames(
      dbh.db,
      clientErrorStats.by_app
        .slice(0, DAILY_REPORT_CLIENT_ERROR_TOP_N)
        .map((a) => a.client_app_id),
    );

    const appEnv: SchemaVaultsAppEnvironment = getAppEnvironment();
    const authServerUri: string = getAuthServerUrl(appEnv);
    const friendlyName: string = getAuthServerFriendlyName();
    // SCHEMAVAULTS_AUTH_SERVER_THEME_COLOR_1, as a literal color email clients render.
    const accentColor: string = getAuthServerEmailAccentColor();
    // Refresh tokens are always recorded against the auth server's own
    // audience, so the report needs the id to know which row's refresh count is
    // meaningful (all other rows render "N/A").
    const authServerApiServerId: string = getAuthServerAppId();

    const { text, html } = buildDailyAdminReport({
      authServerUri,
      friendlyName,
      accentColor,
      windowStart,
      windowEnd,
      newUsers,
      newOrganizations,
      newErrors,
      mostActiveUsers,
      mostPopularApps,
      mostPopularApis,
      authServerApiServerId,
      clientErrors: {
        stats: clientErrorStats,
        storage: clientErrorStorage,
        appNames: clientErrorAppNames,
      },
      organizationMfa,
      accountDeletions,
    });

    const dateLabel = windowEnd.toISOString().slice(0, 10);

    await sendEmailViaMailServer(
      {
        to: ADMIN_MAILING_LIST_ID,
        subject: `${friendlyName} Daily Admin Report — ${dateLabel}`,
        message: { text, html },
      },
      dbh.db,
      redis,
    );

    return NextResponse.json({
      ok: true,
      users_count: newUsers.length,
      organizations_count: newOrganizations.length,
      errors_count: newErrors.length,
      active_users_count: mostActiveUsers.active_users_count,
      top_most_active_users_count: mostActiveUsers.users.length,
      active_apps_count: mostPopularApps.active_apps_count,
      top_most_popular_apps_count: mostPopularApps.apps.length,
      active_apis_count: mostPopularApis.active_apis_count,
      top_most_popular_apis_count: mostPopularApis.apis.length,
      client_errors_count: clientErrorStats.totals.errors,
      client_error_groups_count: clientErrorStats.totals.groups,
      organization_mfa_removals_count: organizationMfa.removals_total,
      account_deletions_pending_count: accountDeletions.pending_total,
      window_start: windowStart.toISOString(),
      window_end: windowEnd.toISOString(),
    });
  } catch (err: unknown) {
    console.error("[sendDailyReportHandler] failed:", err);
    await captureServerException(dbh.db, err, {
      op_name: OP_NAME,
      route: ROUTE,
      uid,
    });
    return NextResponse.json(
      {
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : "Failed to generate or send the daily admin report.",
      },
      { status: 500 },
    );
  }
}

export default sendDailyReportHandler;
