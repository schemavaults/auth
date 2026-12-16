import { requireAuth, z } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import {
  AccountDeletionConflictResponse,
  AccountDeletionRequestView,
} from "@/lib/api/domain-schemas/account-deletion";
import { ErrorResponse, RateLimitedResponse, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { scheduleAccountDeletion } from "@/lib/account-deletion/schedule-account-deletion";
import { ACCOUNT_DELETION_ERRORS } from "@/lib/account-deletion/types";
import { UserRegistry } from "@/lib/auth-db";
import captureServerException from "@/lib/captureServerException";
import loadAccountDeletionSettings from "@/lib/config/account-deletion-settings";
import {
  ACCOUNT_DELETION_IP_RATE_LIMIT,
  ACCOUNT_DELETION_PASSWORD_LOCKOUT,
  ACCOUNT_DELETION_REQUEST_RATE_LIMIT,
  checkRateLimit,
  checkRateLimitCount,
  extractClientIp,
  incrementRateLimitCounter,
  ipRequiredResponse,
  rateLimitResponse,
} from "@/lib/rate-limit";
import { accountDeletionSessionErrorResponses, ROUTE } from "./shared";

const ScheduleAccountDeletionRequest = z
  .object({
    password: z.string().min(1).max(1024).openapi({ description: "The account's current password" }),
  })
  .strict()
  .openapi("ScheduleAccountDeletionRequest", { description: "Unknown keys are rejected." });

const ScheduleAccountDeletionResponse = z
  .object({
    success: z.literal(true),
    message: z.string(),
    data: z.object({ request: AccountDeletionRequestView }),
  })
  .openapi("ScheduleAccountDeletionResponse");

const hours = (seconds: number): number => seconds / 3600;

export const scheduleMyAccountDeletion = defineOperation({
  method: "post",
  path: ROUTE,
  summary: "Schedule the deletion of my account",
  description:
    "Schedules the permanent deletion of the caller's account, confirmed with its password. Nothing is deleted yet: the grace period of the `account_deletion_grace_period_days` server setting starts, during which the account stays usable and the deletion can be cancelled (`DELETE` here, or the single-use link e-mailed to the account's address). " +
    "A daily scheduled job then deletes the account, the organizations it is the only member of, and the apps and API servers it owns. " +
    `Budgets: ${ACCOUNT_DELETION_IP_RATE_LIMIT.maxAttempts} attempts per IP per ${hours(ACCOUNT_DELETION_IP_RATE_LIMIT.windowSeconds)} hour; ` +
    `${ACCOUNT_DELETION_PASSWORD_LOCKOUT.maxAttempts} wrong passwords per account per ${ACCOUNT_DELETION_PASSWORD_LOCKOUT.windowSeconds / 60} minutes (a budget of its own, not the sign-in lockout); ` +
    `${ACCOUNT_DELETION_REQUEST_RATE_LIMIT.maxAttempts} requests (each one e-mails the account) per account per ${hours(ACCOUNT_DELETION_REQUEST_RATE_LIMIT.windowSeconds)} hours.`,
  tags: [API_TAGS.account],
  auth: requireAuth({
    schemes: sessionSchemes,
    delegatedCallers: "refused",
    notes: "Only the user themselves: agents holding a delegated (RFC 8693) token for the user are refused.",
  }),
  request: {
    body: { schema: ScheduleAccountDeletionRequest, contentType: "application/json" },
  },
  responses: {
    200: { description: "The deletion was scheduled", schema: ScheduleAccountDeletionResponse },
    ...validationErrorResponse,
    401: accountDeletionSessionErrorResponses[401],
    403: {
      description: `${accountDeletionSessionErrorResponses[403].description}; or users may not delete their own account (\`error: account_deletion_disabled\`), the caller is a service account (\`error: service_account\`), or the password is wrong (\`error: invalid_password\`)`,
      schema: ErrorResponse,
    },
    409: {
      description:
        "A deletion is already scheduled (`error: account_deletion_already_scheduled`), or something stops it (`error: account_deletion_blocked`, `data.blockers` says what)",
      schema: AccountDeletionConflictResponse,
    },
    429: {
      description:
        "Too many attempts from this IP, too many wrong passwords for this account, or too many deletion requests for this account; `Retry-After` says when to retry",
      schema: RateLimitedResponse,
    },
    500: { description: "Failed to schedule the deletion", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db, redis } = ctx.context;

    const ip = extractClientIp(ctx.request);
    if (!ip) {
      return ipRequiredResponse();
    }
    {
      const result = await checkRateLimit(redis.client, ACCOUNT_DELETION_IP_RATE_LIMIT, { ip });
      if (!result.allowed) return rateLimitResponse(result);
    }

    try {
      const settings = await loadAccountDeletionSettings(db, redis.client);
      if (!settings.enabled) {
        return ctx.json(403, {
          success: false,
          message: "Deleting your own account is turned off by the administrator.",
          error: ACCOUNT_DELETION_ERRORS.disabled,
        });
      }
      if (user.service_account === true) {
        return ctx.json(403, {
          success: false,
          message: "Service accounts cannot delete themselves.",
          error: ACCOUNT_DELETION_ERRORS.service_account,
        });
      }

      // Failure-counted: the right password is refused too while the budget is spent.
      const lockout = await checkRateLimitCount(redis.client, ACCOUNT_DELETION_PASSWORD_LOCKOUT, { uid: user.uid });
      if (!lockout.allowed) return rateLimitResponse(lockout);
      const { matches } = await new UserRegistry(db).comparePassword(user.uid, ctx.body.password);
      if (!matches) {
        await incrementRateLimitCounter(redis.client, ACCOUNT_DELETION_PASSWORD_LOCKOUT, { uid: user.uid });
        return ctx.json(403, {
          success: false,
          message: "The password is incorrect.",
          error: ACCOUNT_DELETION_ERRORS.invalid_password,
        });
      }

      const result = await scheduleAccountDeletion({
        db,
        redis,
        user,
        grace_period_days: settings.grace_period_days,
        request: ctx.request,
      });
      switch (result.kind) {
        case "already_scheduled":
          return ctx.json(409, {
            success: false,
            message: "Your account is already scheduled for deletion.",
            error: ACCOUNT_DELETION_ERRORS.already_scheduled,
          });
        case "blocked":
          return ctx.json(409, {
            success: false,
            message: "Your account cannot be deleted yet.",
            error: ACCOUNT_DELETION_ERRORS.blocked,
            data: { blockers: result.blockers },
          });
        case "rate_limited":
          return rateLimitResponse(result.result);
        case "scheduled":
          return ctx.json(200, {
            success: true,
            message: result.request.notification_sent
              ? "Your account is scheduled for deletion. We e-mailed you a link to cancel it."
              : "Your account is scheduled for deletion.",
            data: { request: result.request },
          });
      }
    } catch (e: unknown) {
      await captureServerException(db, e, { op_name: "POST_my_account_deletion", route: ROUTE, uid: user.uid });
      return ctx.json(500, { success: false, message: "Failed to schedule the deletion of your account" });
    }
  },
});
