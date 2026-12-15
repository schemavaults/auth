import { mfaProofSchema } from "@schemavaults/auth-common";
import { withOpenApi, z } from "@schemavaults/openapi-operations";
import { ACCOUNT_DELETION_REFUSAL_ERRORS } from "@/lib/account-deletion/policy";

/** Schemas of `DELETE /api/me` (self-service account deletion). */

export const DeleteMyAccountRequest = z
  .object({
    email_confirmation: z.string().min(1).max(320).openapi({
      description:
        "The account's e-mail address, typed by the user to confirm (letter case and surrounding spaces are ignored).",
      example: "jane@example.com",
    }),
    password: z.string().min(1).max(255).openapi({
      description: "The account's current password (re-authentication).",
    }),
    mfa_proof: withOpenApi(mfaProofSchema, {
      description:
        "Required when the account has a verified MFA factor: a current TOTP code (`type: totp`), a passkey assertion for the challenge issued by `POST /api/user/mfa/webauthn/authenticate-options` (`type: webauthn`), or an unused recovery code (`type: recovery_code`). Ignored otherwise.",
    }).optional(),
  })
  .strict()
  .openapi("DeleteMyAccountRequest");

export const DeleteMyAccountResult = z
  .object({
    success: z.literal(true),
    message: z.string(),
    data: z.object({
      deleted_uid: z.guid().openapi({ description: "The deleted account's uid (never assigned again)" }),
      deleted_organization_ids: z.array(z.string()).readonly().openapi({
        description: "Organizations deleted with the account because it was their only member",
      }),
    }),
  })
  .openapi("DeleteMyAccountResult");

export const AccountDeletionOrganizationRef = z
  .object({
    organization_id: z.string(),
    name: z.string(),
  })
  .openapi("AccountDeletionOrganization");

export const AccountDeletionRefused = z
  .object({
    success: z.literal(false),
    error: z.enum([
      ACCOUNT_DELETION_REFUSAL_ERRORS.soleOwner,
      ACCOUNT_DELETION_REFUSAL_ERRORS.lastPlatformAdministrator,
    ]),
    message: z.string(),
    organizations: z.array(AccountDeletionOrganizationRef).readonly().optional().openapi({
      description:
        "With `sole_owner_of_shared_organizations`: the organizations that would be left without an owner",
    }),
  })
  .openapi("AccountDeletionRefused", {
    description:
      "The account may not be deleted yet: `sole_owner_of_shared_organizations` (hand ownership over or remove the other members first) or `last_platform_administrator` (promote another administrator first). Nothing was deleted.",
  });
