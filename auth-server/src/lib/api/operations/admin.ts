import type { AnyOperationDefinition } from "@schemavaults/openapi-operations";
import { listServerSettings } from "@/app/api/admin/settings/operation";
import { updateServerSetting } from "@/app/api/admin/settings/[key]/operation";
import { listAllUsers } from "@/app/api/admin/users/list/operation";
import { deleteUserAccount } from "@/app/api/admin/users/[uid]/operation";
import { disableUser, enableUser } from "@/app/api/admin/users/[uid]/disable/operation";
import { listUserMfaFactorTypes, resetUserMfa } from "@/app/api/admin/users/[uid]/mfa/operation";
import { resendUserVerificationEmail } from "@/app/api/admin/users/[uid]/resend-verification/operation";
import { listUserIssuedTokens } from "@/app/api/admin/users/[uid]/tokens/operation";
import { listUserEmailLog } from "@/app/api/admin/users/[uid]/email-log/operation";
import { promoteUserToAdmin } from "@/app/api/admin/promote/[uid]/operation";
import { createInviteCode, listInviteCodes } from "@/app/api/admin/invite-codes/operation";
import { revokeInviteCode } from "@/app/api/admin/invite-codes/[invite_code]/operation";
import { countInviteCodeUsages } from "@/app/api/admin/invite-codes/[invite_code]/usages/operation";
import { listBrandingAssets } from "@/app/api/admin/branding/operation";
import { removeBrandingAsset, uploadBrandingAsset } from "@/app/api/admin/branding/[asset]/operation";
import { deleteError } from "@/app/api/admin/errors/[error_id]/operation";
import { purgeErrorsBefore } from "@/app/api/admin/errors/operation";
import { listClientErrors, purgeClientErrorsBefore } from "@/app/api/admin/client-errors/operation";
import { getClientErrorSummaryStats } from "@/app/api/admin/client-errors/stats/operation";
import {
  purgeExpiredClientErrorsViaGet,
  purgeExpiredClientErrorsViaPost,
} from "@/app/api/admin/client-errors/purge-expired/operation";
import { purgeExpiredLogsViaGet, purgeExpiredLogsViaPost } from "@/app/api/admin/logs/purge-expired/operation";
import { rollUpLogsViaGet, rollUpLogsViaPost } from "@/app/api/admin/logs/roll-up/operation";
import { listLogRollups } from "@/app/api/admin/logs/rollups/operation";
import {
  enforceOrganizationMfaRequirementsViaGet,
  enforceOrganizationMfaRequirementsViaPost,
} from "@/app/api/admin/organizations/enforce-mfa-requirements/operation";
import {
  processDueAccountDeletionsViaGet,
  processDueAccountDeletionsViaPost,
} from "@/app/api/admin/account-deletions/process-due/operation";
import { deleteClientError, getClientError } from "@/app/api/admin/client-errors/[client_error_id]/operation";
import { listServerTraces } from "@/app/api/admin/server-traces/operation";
import { listServerTraceOperations } from "@/app/api/admin/server-traces/operations/operation";
import { sendDailyReportViaGet, sendDailyReportViaPost } from "@/app/api/admin/send-daily-report/operation";

/** Operations of the "admin" domain, in the order they appear in the docs. */
export const adminOperations: readonly AnyOperationDefinition[] = [
  // Users
  listAllUsers,
  deleteUserAccount,
  disableUser,
  enableUser,
  listUserMfaFactorTypes,
  resetUserMfa,
  resendUserVerificationEmail,
  listUserIssuedTokens,
  listUserEmailLog,
  promoteUserToAdmin,
  processDueAccountDeletionsViaGet,
  processDueAccountDeletionsViaPost,
  // Organizations
  enforceOrganizationMfaRequirementsViaGet,
  enforceOrganizationMfaRequirementsViaPost,
  // Invite codes
  listInviteCodes,
  createInviteCode,
  revokeInviteCode,
  countInviteCodeUsages,
  // Settings & branding
  listServerSettings,
  updateServerSetting,
  listBrandingAssets,
  uploadBrandingAsset,
  removeBrandingAsset,
  // Diagnostics
  purgeErrorsBefore,
  deleteError,
  listClientErrors,
  getClientErrorSummaryStats,
  getClientError,
  deleteClientError,
  purgeClientErrorsBefore,
  purgeExpiredClientErrorsViaGet,
  purgeExpiredClientErrorsViaPost,
  purgeExpiredLogsViaGet,
  purgeExpiredLogsViaPost,
  rollUpLogsViaGet,
  rollUpLogsViaPost,
  listLogRollups,
  listServerTraces,
  listServerTraceOperations,
  sendDailyReportViaGet,
  sendDailyReportViaPost,
];
