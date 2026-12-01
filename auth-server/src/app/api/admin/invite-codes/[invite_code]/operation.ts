import { inviteCodeFormatSchema, type InviteCode } from "@schemavaults/auth-common";
import { z, requireAuth, withOpenApi } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { InviteCodeRecord } from "@/lib/api/domain-schemas/admin";
import { adminErrorResponses, ErrorResponse, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { type RevokeInviteCodeResult, UserRegistry } from "@/lib/auth-db";
import captureServerException from "@/lib/captureServerException";

const ROUTE = "/api/admin/invite-codes/{invite_code}";
const LEGACY_ROUTE = "/api/admin/invite-codes/[invite_code]";

export const revokeInviteCode = defineOperation({
  method: "delete",
  path: ROUTE,
  summary: "Revoke an invite code",
  description:
    "Revokes the invite code: registration refuses it from now on (400), whatever uses it has left. Nothing else changes: the code stays listed by `GET /api/admin/invite-codes` (with `revoked_at` / `revoked_by`) and keeps its `max_uses`, and the accounts that registered with it keep their accounts and still count as its usages (`GET /api/admin/invite-codes/{invite_code}/usages`); `usage_count` is that final count. A registration racing the revocation either completes first, and is counted, or is refused. Idempotent: revoking a revoked code changes nothing and answers `already_revoked: true` with the first revocation. A revocation cannot be undone.",
  tags: [API_TAGS.admin],
  auth: requireAuth({ schemes: sessionSchemes, routeGuard: "admin" }),
  request: {
    params: z.object({
      invite_code: withOpenApi(inviteCodeFormatSchema, { description: "The invite code", example: "WELCOME-2025" }),
    }),
  },
  responses: {
    200: {
      description: "The invite code is revoked",
      schema: z.object({
        success: z.literal(true),
        message: z.string(),
        data: z.object({
          invite_code: InviteCodeRecord,
          already_revoked: z
            .boolean()
            .openapi({ description: "True when the code had been revoked before: nothing changed" }),
          usage_count: z
            .number()
            .int()
            .nonnegative()
            .openapi({ description: "Accounts that registered with the code; revoking it does not affect them" }),
        }),
      }),
    },
    ...validationErrorResponse,
    ...adminErrorResponses,
    404: { description: "No such invite code", schema: ErrorResponse },
    500: { description: "Failed to revoke the invite code", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db } = ctx.context;
    const invite_code: InviteCode = ctx.params.invite_code;

    let result: RevokeInviteCodeResult | null;
    try {
      result = await new UserRegistry(db).revokeInviteCode(invite_code, user.uid);
    } catch (e: unknown) {
      await captureServerException(db, e, {
        op_name: "DELETE_revoke_invite_code.revokeInviteCode",
        route: LEGACY_ROUTE,
        uid: user.uid,
        context: { invite_code },
      });
      return ctx.json(500, { success: false, message: "Failed to revoke the invite code!" });
    }

    if (!result) {
      return ctx.json(404, { success: false, message: "Invite code not found" });
    }

    return ctx.json(200, {
      success: true,
      message: result.already_revoked
        ? "The invite code was already revoked"
        : "Revoked the invite code: it can no longer be used to register",
      data: result,
    });
  },
});
