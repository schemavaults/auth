import { requireAuth, z } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { AccountDeletionStatus } from "@/lib/api/domain-schemas/account-deletion";
import { ErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { loadAccountDeletionStatus } from "@/lib/account-deletion/load-account-deletion-status";
import captureServerException from "@/lib/captureServerException";
import { accountDeletionSessionErrorResponses, ROUTE } from "./shared";

const GetAccountDeletionStatusResponse = z
  .object({ success: z.literal(true), message: z.string(), data: AccountDeletionStatus })
  .openapi("GetAccountDeletionStatusResponse");

export const getMyAccountDeletion = defineOperation({
  method: "get",
  path: ROUTE,
  summary: "Get my account deletion status",
  description:
    "Whether the caller's account is scheduled for deletion (`request`), whether users may schedule it (`enabled`) and with which grace period, what would stop a deletion (`blockers`) and what one would delete besides the account (`impact`).",
  tags: [API_TAGS.account],
  auth: requireAuth({
    schemes: sessionSchemes,
    delegatedCallers: "refused",
    notes:
      "Only the user themselves: agents holding a delegated (RFC 8693) token for the user are refused, since the blockers and the impact name the user's organizations.",
  }),
  responses: {
    200: { description: "The caller's account deletion status", schema: GetAccountDeletionStatusResponse },
    ...accountDeletionSessionErrorResponses,
    500: { description: "Failed to load the status", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db, redis } = ctx.context;
    try {
      const status = await loadAccountDeletionStatus(db, user.uid, redis.client);
      return ctx.json(200, {
        success: true,
        message: status.request ? "Your account is scheduled for deletion" : "Your account is not scheduled for deletion",
        data: status,
      });
    } catch (e: unknown) {
      await captureServerException(db, e, { op_name: "GET_my_account_deletion", route: ROUTE, uid: user.uid });
      return ctx.json(500, { success: false, message: "Failed to load your account deletion status" });
    }
  },
});
