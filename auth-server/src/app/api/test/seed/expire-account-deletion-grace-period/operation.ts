import { z, publicAccess } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import {
  TEST_ENVIRONMENT_ONLY_NOTE,
  TEST_ENVIRONMENT_UNAVAILABLE_BODY,
  TestEnvironmentErrorResponse,
} from "@/lib/api/domain-schemas/test-environment";
import { ErrorResponse, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { UserRegistry } from "@/lib/auth-db";
import { setAccountDeletionScheduledFor } from "@/lib/auth-db/account-deletion-requests";

/**
 * Test-only helper: ends the grace period of a user's scheduled account
 * deletion now, so the E2E suite can run the deletion job without waiting
 * days.
 */
export const expireTestAccountDeletionGracePeriod = defineOperation({
  method: "post",
  path: "/api/test/seed/expire-account-deletion-grace-period",
  summary: "End the grace period of an account deletion",
  description:
    "Moves the end of the grace period of the user's scheduled account deletion (see `POST /api/me/account-deletion`) to one millisecond ago, so the next run of `/api/admin/account-deletions/process-due` deletes the account.",
  tags: [API_TAGS.testEnvironment],
  auth: publicAccess(TEST_ENVIRONMENT_ONLY_NOTE),
  request: {
    body: {
      lenientContentType: true,
      schema: z
        .object({
          email: z.string().openapi({ description: "E-mail address of the user", example: "user@example.com" }),
        })
        .openapi("ExpireTestAccountDeletionGracePeriodRequest"),
    },
  },
  responses: {
    200: {
      description: "The grace period ended",
      schema: z
        .object({ success: z.literal(true), scheduled_for: z.number() })
        .openapi("ExpireTestAccountDeletionGracePeriodResponse"),
    },
    ...validationErrorResponse,
    404: {
      description:
        "The auth server does not run in the `test` app environment, no user has that e-mail address, or their account is not scheduled for deletion",
      schema: z.union([TestEnvironmentErrorResponse, ErrorResponse]),
    },
  },
  handler: async (ctx) => {
    const { db, environment } = ctx.context;
    if (environment !== "test") {
      return ctx.json(404, TEST_ENVIRONMENT_UNAVAILABLE_BODY);
    }

    const user = await new UserRegistry(db).getUserByEmail(ctx.body.email);
    if (!user) {
      return ctx.json(404, { success: false, message: "User not found" });
    }

    const scheduled_for: number = Date.now() - 1;
    if (!(await setAccountDeletionScheduledFor(db, user.uid, scheduled_for))) {
      return ctx.json(404, { success: false, message: "The user's account is not scheduled for deletion" });
    }
    return ctx.json(200, { success: true, scheduled_for });
  },
});
