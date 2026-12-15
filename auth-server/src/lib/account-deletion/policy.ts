/**
 * The rules of self-service account deletion (`DELETE /api/me`), kept free
 * of the database and of `server-only` so the account page and the unit
 * tests use the same code as the endpoint.
 *
 * The account itself is removed by `deleteUser()` (a hard delete). These
 * rules only decide whether it may be, and what happens to the user's
 * organizations, which `deleteUser()` decides the same way:
 *
 * - an organization where the user is the only member is deleted with the
 *   account (with its apps, API servers, invitations);
 * - an organization with other members keeps them, and only loses the
 *   user's membership. If the user is its only owner, that would leave
 *   the remaining members without an owner, so the deletion is refused
 *   until the user hands ownership over or removes the other members;
 * - the last platform administrator cannot delete their account: nobody
 *   would be left to administer the deployment.
 */

/** One of the user's own organization memberships, as the rules see it. */
export interface AccountDeletionMembership {
  readonly organization_id: string;
  readonly organization_name: string;
  /** The user's own role in the organization (`owner` or `member`). */
  readonly role: string;
  /** Members of the organization other than the user (real membership rows). */
  readonly other_member_count: number;
  /** Owners of the organization other than the user. */
  readonly other_owner_count: number;
}

/** What the rules need to know about the account. */
export interface AccountDeletionSnapshot {
  readonly memberships: readonly AccountDeletionMembership[];
  readonly is_platform_admin: boolean;
  /** Platform administrators other than the user who can still sign in (not disabled). */
  readonly other_platform_admin_count: number;
}

/** An organization named in a deletion preview or refusal. */
export interface AccountDeletionOrganization {
  readonly organization_id: string;
  readonly name: string;
}

/** What deleting the account would do, or why it may not happen yet. */
export interface AccountDeletionPreview {
  /** Whether the account may be deleted now. */
  readonly allowed: boolean;
  /** Organizations where the user is the only member: deleted with the account. */
  readonly organizations_deleted: readonly AccountDeletionOrganization[];
  /** Organizations with other members whose only owner is the user: they block the deletion. */
  readonly organizations_blocking: readonly AccountDeletionOrganization[];
  /** The user is the last platform administrator who can sign in: blocks the deletion. */
  readonly last_platform_administrator: boolean;
}

/** Machine readable codes of the 409 refusals of `DELETE /api/me`. */
export const ACCOUNT_DELETION_REFUSAL_ERRORS = {
  soleOwner: "sole_owner_of_shared_organizations",
  lastPlatformAdministrator: "last_platform_administrator",
} as const;

export type AccountDeletionRefusalError =
  (typeof ACCOUNT_DELETION_REFUSAL_ERRORS)[keyof typeof ACCOUNT_DELETION_REFUSAL_ERRORS];

export type AccountDeletionRefusal =
  | {
      readonly error: typeof ACCOUNT_DELETION_REFUSAL_ERRORS.soleOwner;
      readonly message: string;
      readonly organizations: readonly AccountDeletionOrganization[];
    }
  | {
      readonly error: typeof ACCOUNT_DELETION_REFUSAL_ERRORS.lastPlatformAdministrator;
      readonly message: string;
    };

function toOrganization(membership: AccountDeletionMembership): AccountDeletionOrganization {
  return { organization_id: membership.organization_id, name: membership.organization_name };
}

function byOrganizationId(a: AccountDeletionOrganization, b: AccountDeletionOrganization): number {
  return a.organization_id < b.organization_id ? -1 : a.organization_id > b.organization_id ? 1 : 0;
}

/** Applies the rules above to a snapshot of the account. */
export function evaluateAccountDeletion(snapshot: AccountDeletionSnapshot): AccountDeletionPreview {
  const organizations_deleted: AccountDeletionOrganization[] = [];
  const organizations_blocking: AccountDeletionOrganization[] = [];

  for (const membership of snapshot.memberships) {
    if (membership.other_member_count <= 0) {
      organizations_deleted.push(toOrganization(membership));
    } else if (membership.role === "owner" && membership.other_owner_count <= 0) {
      organizations_blocking.push(toOrganization(membership));
    }
    // Otherwise only the user's membership goes; the organization keeps
    // its other members and at least one owner (or the user was not one).
  }

  const last_platform_administrator: boolean =
    snapshot.is_platform_admin && snapshot.other_platform_admin_count <= 0;

  return {
    allowed: organizations_blocking.length === 0 && !last_platform_administrator,
    organizations_deleted: organizations_deleted.sort(byOrganizationId),
    organizations_blocking: organizations_blocking.sort(byOrganizationId),
    last_platform_administrator,
  };
}

/**
 * The refusal `DELETE /api/me` answers with (409), or null when the
 * account may be deleted. Organizations without an owner come first: the
 * user can resolve them themselves.
 */
export function getAccountDeletionRefusal(preview: AccountDeletionPreview): AccountDeletionRefusal | null {
  if (preview.organizations_blocking.length > 0) {
    const names: string = preview.organizations_blocking
      .map((organization) => `${organization.name} (${organization.organization_id})`)
      .join(", ");
    return {
      error: ACCOUNT_DELETION_REFUSAL_ERRORS.soleOwner,
      message: `You are the only owner of ${preview.organizations_blocking.length === 1 ? "an organization" : "organizations"} that still ${preview.organizations_blocking.length === 1 ? "has" : "have"} other members: ${names}. Make another member an owner, or remove the other members, before deleting your account.`,
      organizations: preview.organizations_blocking,
    };
  }
  if (preview.last_platform_administrator) {
    return {
      error: ACCOUNT_DELETION_REFUSAL_ERRORS.lastPlatformAdministrator,
      message:
        "You are the last platform administrator. Promote another user to administrator before deleting your account.",
    };
  }
  return null;
}

/**
 * Whether the address the user typed to confirm the deletion is their
 * account's address: surrounding whitespace and letter case are ignored,
 * nothing else is.
 */
export function isAccountDeletionEmailConfirmed(typed: string, account_email: string): boolean {
  const normalize = (email: string): string => email.trim().toLowerCase();
  const expected: string = normalize(account_email);
  return expected.length > 0 && normalize(typed) === expected;
}
