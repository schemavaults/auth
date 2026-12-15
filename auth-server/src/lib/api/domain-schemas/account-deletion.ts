import { z } from "@schemavaults/openapi-operations";
import {
  MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN,
  MAX_ACCOUNT_DELETIONS_PER_RUN,
} from "@/lib/account-deletion/policy";
import { accountDeletionSkipReasons } from "@/lib/account-deletion/types";

/**
 * Schemas shared by the account deletion operations
 * (`/api/me/account-deletion`, `/api/auth/account-deletion/cancel`, the
 * `/api/admin/account-deletions/process-due` job). The TypeScript shapes
 * live in `@/lib/account-deletion/types` (client-safe).
 */

const OrganizationRef = z
  .object({
    organization_id: z.string(),
    organization_name: z.string(),
  })
  .openapi("AccountDeletionOrganization");

export const AccountDeletionRequestView = z
  .object({
    request_id: z.guid(),
    requested_at: z.number().openapi({ description: "Unix epoch milliseconds" }),
    scheduled_for: z.number().openapi({
      description:
        "End of the grace period (Unix epoch milliseconds). The daily scheduled job deletes the account on or shortly after it.",
    }),
    grace_period_days: z.number().int(),
    notification_sent: z.boolean().openapi({
      description: "Whether the mail server accepted the e-mail carrying the cancellation link (the scheduled job retries it otherwise)",
    }),
  })
  .openapi("AccountDeletionRequest", { description: "A pending deletion of the caller's account." });

export const AccountDeletionBlocker = z
  .discriminatedUnion("code", [
    z.object({ code: z.literal("administrator") }),
    z.object({ code: z.literal("sole_owner_of_organizations"), organizations: z.array(OrganizationRef) }),
  ])
  .openapi("AccountDeletionBlocker", {
    description:
      "What stops the deletion: `administrator` (the account is a platform administrator: administrators cannot delete their own account, another administrator can delete it), `sole_owner_of_organizations` (the only owner of organizations that have other members: transfer ownership or remove the members first).",
  });

export const AccountDeletionImpact = z
  .object({
    organizations_deleted: z
      .array(OrganizationRef)
      .openapi({ description: "Organizations the account is the only member of, deleted with it (with their apps and API servers)" }),
    organization_memberships_removed: z.number().int().openapi({ description: "Memberships of organizations that are kept" }),
    owned_apps_deleted: z.number().int().openapi({ description: "Client applications the account owns itself" }),
    owned_api_servers_deleted: z.number().int().openapi({ description: "API servers the account owns itself" }),
  })
  .openapi("AccountDeletionImpact", { description: "What deleting the account deletes besides it." });

export const AccountDeletionStatus = z
  .object({
    enabled: z.boolean().openapi({ description: "Whether users may schedule their account's deletion (`allow_account_self_deletion`)" }),
    grace_period_days: z.number().int().openapi({ description: "The grace period a new request gets" }),
    request: AccountDeletionRequestView.nullable(),
    blockers: z.array(AccountDeletionBlocker),
    impact: AccountDeletionImpact,
  })
  .openapi("AccountDeletionStatus");

/** `{ success: false, message, error }` of the account deletion endpoints. */
export const AccountDeletionErrorResponse = z
  .object({
    success: z.literal(false),
    message: z.string(),
    error: z.string().optional(),
  })
  .openapi("AccountDeletionErrorResponse");

/** The blocked 409: `data.blockers` says what stops the deletion. */
export const AccountDeletionConflictResponse = z
  .object({
    success: z.literal(false),
    message: z.string(),
    error: z.enum(["account_deletion_already_scheduled", "account_deletion_blocked"]),
    data: z.object({ blockers: z.array(AccountDeletionBlocker) }).optional(),
  })
  .openapi("AccountDeletionConflictResponse");

export const AccountDeletionSkipReason = z.enum(accountDeletionSkipReasons);

export const ProcessDueAccountDeletionsResult = z
  .object({
    success: z.literal(true),
    message: z.string(),
    data: z.object({
      deleted_accounts: z
        .array(
          z.object({
            uid: z.guid(),
            request_id: z.guid(),
            scheduled_for: z.number(),
            deleted_organizations: z
              .array(z.string())
              .openapi({ description: "Organizations deleted with the account (it was their only member)" }),
          }),
        )
        .openapi({ description: `Accounts deleted by this run (at most ${MAX_ACCOUNT_DELETIONS_PER_RUN} per run)` }),
      skipped_accounts: z
        .array(
          z.object({
            uid: z.guid(),
            request_id: z.guid(),
            scheduled_for: z.number(),
            reason: AccountDeletionSkipReason,
          }),
        )
        .openapi({
          description: `Due requests this run left pending: the account is disabled or blocked (only those among the at most ${MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN} requests a run examines)`,
        }),
      failed: z.number().int().openapi({ description: "Due requests whose deletion failed (recorded to the errors table)" }),
      notifications_sent: z.number().int(),
      notifications_failed: z.number().int(),
    }),
  })
  .openapi("ProcessDueAccountDeletionsResult");
