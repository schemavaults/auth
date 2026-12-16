import { requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { ErrorResponse, SuccessMessageResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { cancelAccountDeletion } from "@/lib/account-deletion/cancel-account-deletion";
import { ACCOUNT_DELETION_ERRORS } from "@/lib/account-deletion/types";
import captureServerException from "@/lib/captureServerException";
import { accountDeletionSessionErrorResponses, ROUTE } from "./shared";

export const cancelMyAccountDeletion = defineOperation({
  method: "delete",
  path: ROUTE,
  summary: "Cancel the deletion of my account",
  description:
    "Cancels the caller's scheduled account deletion; the account is kept. The cancellation link e-mailed with the request stops working.",
  tags: [API_TAGS.account],
  auth: requireAuth({
    schemes: sessionSchemes,
    delegatedCallers: "refused",
    notes: "Only the user themselves: agents holding a delegated (RFC 8693) token for the user are refused.",
  }),
  responses: {
    200: { description: "The deletion was cancelled", schema: SuccessMessageResponse },
    ...accountDeletionSessionErrorResponses,
    404: { description: "No deletion is scheduled (`error: account_deletion_not_scheduled`)", schema: ErrorResponse },
    500: { description: "Failed to cancel the deletion", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db } = ctx.context;
    try {
      const cancelled: boolean = await cancelAccountDeletion({ db, user, request: ctx.request });
      if (!cancelled) {
        return ctx.json(404, {
          success: false,
          message: "Your account is not scheduled for deletion.",
          error: ACCOUNT_DELETION_ERRORS.not_scheduled,
        });
      }
      return ctx.json(200, { success: true, message: "The deletion of your account was cancelled." });
    } catch (e: unknown) {
      await captureServerException(db, e, { op_name: "DELETE_my_account_deletion", route: ROUTE, uid: user.uid });
      return ctx.json(500, { success: false, message: "Failed to cancel the deletion of your account" });
    }
  },
});
