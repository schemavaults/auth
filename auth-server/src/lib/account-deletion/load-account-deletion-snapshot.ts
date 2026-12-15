import "server-only";

import { getHardcodedOrgs } from "@schemavaults/auth-common";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { UserNotFoundError } from "@/lib/auth-db/users/set-user-disabled";
import type { AccountDeletionMembership, AccountDeletionSnapshot } from "./policy";

export interface LoadAccountDeletionSnapshotOptions {
  /**
   * Lock what the rules read (`SELECT ... FOR UPDATE`) so it cannot change
   * before the delete in the same transaction commits. Only valid inside a
   * transaction; leave it off for a read-only preview.
   */
  readonly lock?: boolean;
}

/**
 * Reads what `evaluateAccountDeletion()` needs about the account `uid`.
 *
 * With `lock`, it locks, in this order:
 * - the platform administrators' rows (when the user is one): two
 *   administrators deleting their accounts at the same moment would both
 *   count the other and leave none. The second now waits for the first to
 *   commit, and Postgres then skips the deleted row;
 * - the rows of the user's organizations: a membership insert (invitation
 *   accepted, member added) takes a key-share lock on its organization's
 *   row, so it waits until the deletion has decided whether to delete the
 *   organization;
 * - their membership rows: a concurrent demotion or removal of the other
 *   owner waits too (it locks the same rows, see
 *   `updateOrganizationMemberRole()`).
 * Rows are locked in a fixed order (uid, organization id) so these
 * transactions never deadlock one another.
 *
 * System (hardcoded) organizations are left out: they are not rows and
 * `deleteUser()` never deletes them.
 *
 * @throws {UserNotFoundError} when the account does not exist.
 */
export async function loadAccountDeletionSnapshot(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  uid: string,
  options: LoadAccountDeletionSnapshotOptions = {},
): Promise<AccountDeletionSnapshot> {
  const lock: boolean = options.lock === true;

  const user = await db
    .selectFrom("users")
    .select(["uid", "admin"])
    .where("uid", "=", uid)
    .executeTakeFirst();
  if (!user) {
    throw new UserNotFoundError(uid);
  }
  const is_platform_admin: boolean = user.admin === true;

  let other_platform_admin_count = 0;
  if (is_platform_admin) {
    const admins = await db
      .selectFrom("users")
      .select("uid")
      .where("admin", "=", true)
      .where((eb) => eb.or([eb("disabled", "is", null), eb("disabled", "=", false)]))
      .where("service_account_app_id", "is", null)
      .orderBy("uid")
      .$if(lock, (qb) => qb.forUpdate())
      .execute();
    other_platform_admin_count = admins.filter((admin) => admin.uid !== uid).length;
  }

  const hardcodedOrgIds: ReadonlySet<string> = new Set(
    getHardcodedOrgs().map((org) => org.organization_id),
  );
  const ownRows = await db
    .selectFrom("organization_membership_roles")
    .select(["organization_id", "role"])
    .where("uid", "=", uid)
    .execute();
  const ownRoles = new Map<string, string>();
  for (const row of ownRows) {
    if (hardcodedOrgIds.has(row.organization_id)) continue;
    // One row per membership; should there ever be two, owner wins.
    if (ownRoles.get(row.organization_id) !== "owner") {
      ownRoles.set(row.organization_id, row.role);
    }
  }
  const organizationIds: string[] = [...ownRoles.keys()].sort();
  if (organizationIds.length === 0) {
    return { memberships: [], is_platform_admin, other_platform_admin_count };
  }

  const organizations = await db
    .selectFrom("organizations")
    .select(["organization_id", "name"])
    .where("organization_id", "in", organizationIds)
    .orderBy("organization_id")
    .$if(lock, (qb) => qb.forUpdate())
    .execute();

  const memberRows = await db
    .selectFrom("organization_membership_roles")
    .select(["organization_id", "uid", "role"])
    .where("organization_id", "in", organizationIds)
    .orderBy("organization_id")
    .orderBy("uid")
    .$if(lock, (qb) => qb.forUpdate())
    .execute();

  const memberships: AccountDeletionMembership[] = organizations.map((organization) => {
    const others = memberRows.filter(
      (row) => row.organization_id === organization.organization_id && row.uid !== uid,
    );
    return {
      organization_id: organization.organization_id,
      organization_name: organization.name,
      role: ownRoles.get(organization.organization_id) ?? "member",
      other_member_count: new Set(others.map((row) => row.uid)).size,
      other_owner_count: new Set(others.filter((row) => row.role === "owner").map((row) => row.uid)).size,
    };
  });

  return { memberships, is_platform_admin, other_platform_admin_count };
}

export default loadAccountDeletionSnapshot;
