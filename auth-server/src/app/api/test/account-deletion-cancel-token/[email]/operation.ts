import { publicAccess } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import {
  TEST_ENVIRONMENT_ONLY_NOTE,
  TEST_ENVIRONMENT_UNAVAILABLE_BODY,
  TestEnvironmentErrorResponse,
  testEnvironmentUnavailableResponse,
  TestTokenResponse,
  testUserEmailParams,
} from "@/lib/api/domain-schemas/test-environment";
import { API_TAGS } from "@/lib/api/tags";
import { mintAccountDeletionCancelToken } from "@/lib/account-deletion/cancel-token";
import { UserRegistry } from "@/lib/auth-db";
import { getAccountDeletionRequest, rotateAccountDeletionCancelToken } from "@/lib/auth-db/account-deletion-requests";

/**
 * Test-only endpoint that gives a user's scheduled account deletion a new
 * cancellation token and returns it raw (only its digest is stored, so the
 * e-mailed one cannot be read back). The e-mailed link stops working, as it
 * does when the scheduled job retries the e-mail.
 */
export const getTestAccountDeletionCancelToken = defineOperation({
  method: "get",
  path: "/api/test/account-deletion-cancel-token/{email}",
  summary: "Mint an account deletion cancellation token",
  description:
    "Rotates the cancellation token of the user's scheduled account deletion and returns the new one raw instead of e-mailing it, so the E2E suite can drive `POST /api/auth/account-deletion/cancel` without intercepting mail.",
  tags: [API_TAGS.testEnvironment],
  auth: publicAccess(TEST_ENVIRONMENT_ONLY_NOTE),
  request: { params: testUserEmailParams },
  responses: {
    200: { description: "The raw cancellation token", schema: TestTokenResponse },
    400: { description: "The e-mail parameter is empty", schema: TestEnvironmentErrorResponse },
    404: {
      description: `${testEnvironmentUnavailableResponse[404].description}, no user has that e-mail address, or their account is not scheduled for deletion`,
      schema: TestEnvironmentErrorResponse,
    },
    500: { description: "The token could not be created", schema: TestEnvironmentErrorResponse },
  },
  handler: async (ctx) => {
    const { db, environment } = ctx.context;
    if (environment !== "test") {
      return ctx.json(404, TEST_ENVIRONMENT_UNAVAILABLE_BODY);
    }

    const email: string = decodeURIComponent(ctx.params.email);
    if (!email) {
      return ctx.json(400, { error: true, success: false, message: "Missing email parameter" });
    }

    const user = await new UserRegistry(db).getUserByEmail(email);
    if (!user) {
      return ctx.json(404, { error: true, success: false, message: `User not found: ${email}` });
    }

    try {
      const request = await getAccountDeletionRequest(db, user.uid);
      const cancel_token = await mintAccountDeletionCancelToken();
      if (
        !request ||
        !(await rotateAccountDeletionCancelToken(db, { request_id: request.request_id, cancel_token_hash: cancel_token.hash }))
      ) {
        return ctx.json(404, {
          error: true,
          success: false,
          message: `The account of ${email} is not scheduled for deletion`,
        });
      }
      return ctx.json(200, { error: false, success: true, token: cancel_token.token });
    } catch (e: unknown) {
      console.error("[test/account-deletion-cancel-token] Failed to create token:", e);
      return ctx.json(500, { error: true, success: false, message: "Failed to create the cancellation token" });
    }
  },
});
