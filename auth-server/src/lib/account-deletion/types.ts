/**
 * Shapes of self-service account deletion as the API answers them
 * (`GET /api/me/account-deletion` and friends), the endpoints and the
 * machine-readable error codes. Client-safe: the account deletion page and
 * banner import it.
 */

/** Status (GET), schedule (POST) and cancel (DELETE) of the caller's own deletion. */
export const MY_ACCOUNT_DELETION_ENDPOINT = "/api/me/account-deletion" as const;
/** Cancels a deletion with the e-mailed token (POST, public). */
export const ACCOUNT_DELETION_CANCEL_ENDPOINT = "/api/auth/account-deletion/cancel" as const;
/** The public page the e-mail's "Keep my account" link opens (`?token=`). */
export const CANCEL_ACCOUNT_DELETION_PAGE_PATH = "/auth/cancel-account-deletion" as const;

/** The `error` codes the account deletion endpoints answer with. */
export const ACCOUNT_DELETION_ERRORS = {
  /** 403: the `allow_account_self_deletion` setting is off. */
  disabled: "account_deletion_disabled",
  /** 403: service accounts cannot delete themselves. */
  service_account: "service_account",
  /** 403: the password does not match. */
  invalid_password: "invalid_password",
  /** 409: a deletion is already scheduled. */
  already_scheduled: "account_deletion_already_scheduled",
  /** 409: something stops the deletion (`data.blockers`). */
  blocked: "account_deletion_blocked",
  /** 404: no deletion is scheduled. */
  not_scheduled: "account_deletion_not_scheduled",
  /** 404: the e-mailed token matches no pending deletion. */
  invalid_cancel_token: "invalid_account_deletion_cancel_token",
} as const;
export type AccountDeletionErrorCode = (typeof ACCOUNT_DELETION_ERRORS)[keyof typeof ACCOUNT_DELETION_ERRORS];

/** A pending deletion request. */
export interface AccountDeletionRequestView {
  request_id: string;
  /** Unix epoch milliseconds. */
  requested_at: number;
  /** End of the grace period (Unix epoch milliseconds). */
  scheduled_for: number;
  grace_period_days: number;
  /** Whether the mail server accepted the e-mail carrying the cancellation link. */
  notification_sent: boolean;
}

export interface AccountDeletionOrganizationRef {
  organization_id: string;
  organization_name: string;
}

/** Why an account cannot be deleted (yet). */
export const accountDeletionBlockerCodes = ["administrator", "sole_owner_of_organizations"] as const;
export type AccountDeletionBlockerCode = (typeof accountDeletionBlockerCodes)[number];

export type AccountDeletionBlocker =
  /**
   * The account is a platform administrator. Administrators cannot delete
   * their own account; another administrator can delete it.
   */
  | { code: "administrator" }
  /** The account is the only owner of organizations that have other members. */
  | { code: "sole_owner_of_organizations"; organizations: AccountDeletionOrganizationRef[] };

/** What deleting the account deletes besides the account itself. */
export interface AccountDeletionImpact {
  /** Organizations the account is the only member of: deleted with it. */
  organizations_deleted: AccountDeletionOrganizationRef[];
  /** Memberships of organizations that are kept. */
  organization_memberships_removed: number;
  /** Client applications the account owns (not through an organization). */
  owned_apps_deleted: number;
  /** API servers the account owns (not through an organization). */
  owned_api_servers_deleted: number;
}

export interface AccountDeletionStatus {
  /** The `allow_account_self_deletion` setting. */
  enabled: boolean;
  /** The grace period a new request would get. */
  grace_period_days: number;
  /** The pending request, or null. */
  request: AccountDeletionRequestView | null;
  blockers: AccountDeletionBlocker[];
  impact: AccountDeletionImpact;
}

/** Why the scheduled job left a due request pending. */
export const accountDeletionSkipReasons = ["account_disabled", ...accountDeletionBlockerCodes] as const;
export type AccountDeletionSkipReason = (typeof accountDeletionSkipReasons)[number];
