import "server-only";
import { listAccountOrganizationMemberships, type Db } from "./organization-memberships";
import type { AccountDeletionBlocker } from "./types";

/** Whether the account is a platform administrator. */
async function isAdministrator(db: Db, uid: string): Promise<boolean> {
  const user = await db.selectFrom("users").where("uid", "=", uid).select(["admin"]).executeTakeFirst();
  return user?.admin === true;
}

/**
 * What stops the account from being deleted, in a fixed order (an empty
 * list: nothing). Checked when the deletion is scheduled and again by the
 * scheduled job, which leaves a blocked request pending:
 * - `administrator`: the account is a platform administrator. Administrators
 *   cannot delete their own account (the product has no way to drop the
 *   flag); another administrator can delete it;
 * - `sole_owner_of_organizations`: organizations with other members would
 *   be left without an owner. Organizations the account is the only member
 *   of are not a blocker: they are deleted with it.
 */
export async function getAccountDeletionBlockers(db: Db, uid: string): Promise<AccountDeletionBlocker[]> {
  // One after the other: the scheduled job runs this inside its transaction.
  const administrator: boolean = await isAdministrator(db, uid);
  const memberships = await listAccountOrganizationMemberships(db, uid);
  const blockers: AccountDeletionBlocker[] = [];
  if (administrator) {
    blockers.push({ code: "administrator" });
  }
  const soleOwned = memberships.filter(
    (membership) => membership.is_owner && membership.other_owners === 0 && membership.other_members > 0,
  );
  if (soleOwned.length > 0) {
    blockers.push({
      code: "sole_owner_of_organizations",
      organizations: soleOwned.map(({ organization_id, organization_name }) => ({ organization_id, organization_name })),
    });
  }
  return blockers;
}
