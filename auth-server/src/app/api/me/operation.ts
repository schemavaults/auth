import { requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import {
  AccountDeletionRefused,
  DeleteMyAccountRequest,
  DeleteMyAccountResult,
} from "@/lib/api/domain-schemas/account-deletion";
import {
  ErrorResponse,
  RateLimitedResponse,
  sessionErrorResponses,
  validationErrorResponse,
} from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { DELETE_MY_ACCOUNT_ROUTE, handleDeleteMyAccount } from "./delete-my-account";

export const deleteMyAccount = defineOperation({
  method: "delete",
  path: DELETE_MY_ACCOUNT_ROUTE,
  summary: "Delete my account",
  description:
    "Permanently deletes the signed-in user's own account: the same hard delete platform administrators use (`DELETE /api/admin/users/{uid}`). Every per-user record goes (password, sessions and tokens, MFA factors, organization memberships, authorized apps, e-mail log, audit log entries about the account alone); only the uid is kept, so it is never assigned to anyone else. Organizations whose only member is the user are deleted with the account (with their apps, API servers and invitations) and listed in `deleted_organization_ids`. The user re-authenticates in the body: the account's e-mail address typed as confirmation, the current password and, when the account has a verified MFA factor, an MFA proof. Refused with 409 while the user is the only owner of an organization that has other members (`sole_owner_of_shared_organizations`, listing them: make another member an owner or remove the members first) or is the last platform administrator (`last_platform_administrator`). Wrong passwords count against the account's sign-in lockouts (the budgets of `POST /api/auth/login`: 10 per IP + address per 30 minutes, 30 per address per hour, 100 per IP per hour) and wrong MFA proofs against the per-account MFA proof budget (10 per hour); while either is spent the answer is 429. On success the auth server's session cookies are cleared, as logout does. Only the user's own session may call it: delegated tokens (an agent acting for the user) and service accounts are refused. The body must be labelled `application/json`. No e-mail is sent.",
  tags: [API_TAGS.account],
  auth: requireAuth({ schemes: sessionSchemes, delegatedCallers: "refused" }),
  request: {
    body: {
      schema: DeleteMyAccountRequest,
      description:
        "Re-authentication and confirmation. Unknown fields are rejected. Must be labelled `application/json` (no `text/plain` fallback: an HTML form must not be able to send it).",
    },
  },
  responses: {
    200: {
      description: "The account was deleted and the session cookies cleared",
      schema: DeleteMyAccountResult,
    },
    400: {
      description:
        "The body failed validation, the typed e-mail address is not the account's (`error: email_confirmation_mismatch`), or the account has MFA and no `mfa_proof` was sent (`error: mfa_proof_required`)",
      schema: validationErrorResponse[400].schema,
    },
    401: {
      description:
        "The password (`error: invalid_password`) or the MFA proof (`error: invalid_mfa_proof`) was not accepted, or no valid session was presented",
      schema: ErrorResponse,
    },
    403: {
      description: `${sessionErrorResponses[403].description}; the caller is a service account (\`error: service_account_refused\`) or a delegated token (\`error: delegated_caller_refused\`)`,
      schema: ErrorResponse,
    },
    404: { description: "The account no longer exists", schema: ErrorResponse },
    409: {
      description:
        "The account may not be deleted yet (only owner of an organization with other members, or last platform administrator); nothing was deleted",
      schema: AccountDeletionRefused,
    },
    429: {
      description:
        "The account's sign-in lockout or MFA proof lockout is spent; `Retry-After` says when to retry",
      schema: RateLimitedResponse,
    },
    500: { description: "Failed to verify the credentials or to delete the account", schema: ErrorResponse },
  },
  handler: (ctx) =>
    handleDeleteMyAccount({
      request: ctx.request,
      user: ctx.auth.user,
      body: ctx.body,
      db: ctx.context.db,
      redis: ctx.context.redis,
      debug: ctx.context.debug,
    }),
});
