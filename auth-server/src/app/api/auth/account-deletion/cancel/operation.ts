import { publicAccess, z } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { authRateLimitedResponse } from "@/lib/api/domain-schemas/authentication";
import { ErrorResponse, SuccessMessageResponse, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { cancelAccountDeletionWithToken } from "@/lib/account-deletion/cancel-account-deletion";
import { ACCOUNT_DELETION_CANCEL_ENDPOINT, ACCOUNT_DELETION_ERRORS } from "@/lib/account-deletion/types";
import captureServerException from "@/lib/captureServerException";
import {
  ACCOUNT_DELETION_CANCEL_TOKEN_RATE_LIMIT,
  checkRateLimit,
  extractClientIp,
  ipRequiredResponse,
  rateLimitResponse,
} from "@/lib/rate-limit";

const ROUTE = ACCOUNT_DELETION_CANCEL_ENDPOINT;

const CancelAccountDeletionWithTokenRequest = z
  .object({
    token: z
      .string()
      .min(1)
      .max(512)
      .openapi({ description: "The cancellation token from the e-mailed link (`?token=`)" }),
  })
  .strict()
  .openapi("CancelAccountDeletionWithTokenRequest", { description: "Unknown keys are rejected." });

export const cancelAccountDeletionWithEmailToken = defineOperation({
  method: "post",
  path: ROUTE,
  summary: "Cancel an account deletion with the e-mailed token",
  description:
    "Cancels the scheduled deletion the token was e-mailed for; the account is kept. Works signed out: the e-mail's \"Keep my account\" link opens a page whose button posts the token (opening the link changes nothing). The token is single-use and stops working once the deletion is cancelled (either way) or a newer e-mail was sent. " +
    `Rate limited to ${ACCOUNT_DELETION_CANCEL_TOKEN_RATE_LIMIT.maxAttempts} requests per IP per ${ACCOUNT_DELETION_CANCEL_TOKEN_RATE_LIMIT.windowSeconds / 60} minutes.`,
  tags: [API_TAGS.authentication],
  auth: publicAccess("The single-use cancellation token from the e-mail is the credential."),
  request: {
    body: { schema: CancelAccountDeletionWithTokenRequest, contentType: "application/json" },
  },
  responses: {
    200: { description: "The deletion was cancelled", schema: SuccessMessageResponse },
    ...validationErrorResponse,
    404: {
      description:
        "The token matches no scheduled deletion: unknown, already used, replaced by a newer e-mail, or the account is gone (`error: invalid_account_deletion_cancel_token`)",
      schema: ErrorResponse,
    },
    ...authRateLimitedResponse,
    500: { description: "Failed to cancel the deletion", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const { db, redis } = ctx.context;
    const ip = extractClientIp(ctx.request);
    if (!ip) {
      return ipRequiredResponse();
    }
    // Not a guessing limit: the token is 256-bit random and needs none. It
    // bounds the work an anonymous caller can cause.
    const limit = await checkRateLimit(redis.client, ACCOUNT_DELETION_CANCEL_TOKEN_RATE_LIMIT, { ip });
    if (!limit.allowed) {
      return rateLimitResponse(limit);
    }

    try {
      const cancelled: boolean = await cancelAccountDeletionWithToken({ db, token: ctx.body.token, request: ctx.request });
      if (!cancelled) {
        return ctx.json(404, {
          success: false,
          message: "This link is invalid or was already used.",
          error: ACCOUNT_DELETION_ERRORS.invalid_cancel_token,
        });
      }
      return ctx.json(200, { success: true, message: "The deletion of your account was cancelled." });
    } catch (e: unknown) {
      await captureServerException(db, e, { op_name: "POST_cancel_account_deletion_with_token", route: ROUTE });
      return ctx.json(500, { success: false, message: "Failed to cancel the deletion of your account" });
    }
  },
});
