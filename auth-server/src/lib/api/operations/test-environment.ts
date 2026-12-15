import type { AnyOperationDefinition } from "@schemavaults/openapi-operations";
import { getTestAccountDeletionCancelToken } from "@/app/api/test/account-deletion-cancel-token/[email]/operation";
import { getTestEmailVerificationToken } from "@/app/api/test/email-verification-token/[email]/operation";
import { getTestPasswordResetToken } from "@/app/api/test/password-reset-token/[email]/operation";
import { resetRateLimits } from "@/app/api/test/reset-rate-limit/operation";
import { createTestNextjsApp } from "@/app/api/test/seed/create-test-nextjs-app/[api_server_id]/operation";
import { enrollTestUserMfa } from "@/app/api/test/seed/enroll-test-user-mfa/operation";
import { expireTestAccountDeletionGracePeriod } from "@/app/api/test/seed/expire-account-deletion-grace-period/operation";
import { expireTestOrganizationMfaGracePeriod } from "@/app/api/test/seed/expire-organization-mfa-grace-period/operation";
import {
  migrateTestEnvironmentDb,
  migrateTestEnvironmentDbViaGet,
} from "@/app/api/test/seed/migrate-test-environment-db/operation";

/** Operations of the "test-environment" domain, in the order they appear in the docs. */
export const test_environmentOperations: readonly AnyOperationDefinition[] = [
  migrateTestEnvironmentDb,
  migrateTestEnvironmentDbViaGet,
  createTestNextjsApp,
  enrollTestUserMfa,
  expireTestOrganizationMfaGracePeriod,
  expireTestAccountDeletionGracePeriod,
  getTestEmailVerificationToken,
  getTestAccountDeletionCancelToken,
  getTestPasswordResetToken,
  resetRateLimits,
];
