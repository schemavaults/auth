import { z } from "zod";
import { inviteCodeDefinitionSchema } from "./invite-code-definition";

/**
 * An invite code as the auth server stores and lists it: its definition plus,
 * once a platform administrator has revoked it, when and by whom.
 *
 * A revoked code can no longer be used to register. Revoking changes nothing
 * else: `max_uses` keeps its value, and the accounts that registered with the
 * code before keep it, so they still count as its usages.
 *
 * Only the server sets the revocation fields; `inviteCodeDefinitionSchema`
 * (the body that creates a code) does not accept them.
 */
export const inviteCodeRecordSchema = inviteCodeDefinitionSchema.extend({
  revoked_at: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      "When the code was revoked (Unix epoch milliseconds); absent while it can still be used.",
    ),
  revoked_by: z
    .guid()
    .optional()
    .describe(
      "uid of the administrator who revoked the code; absent when it is not revoked, or that account was deleted since.",
    ),
});

export type InviteCodeRecord = z.infer<typeof inviteCodeRecordSchema>;

/** Whether the invite code was revoked (`revoked_at` marks a revocation). */
export function isInviteCodeRevoked<
  T extends Pick<InviteCodeRecord, "revoked_at">,
>(invite_code: T): invite_code is T & { revoked_at: number } {
  return typeof invite_code.revoked_at === "number";
}
