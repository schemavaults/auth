import "server-only";
import { listAccountOrganizationMemberships, type Db } from "./organization-memberships";
import type { AccountDeletionBlocker } from "./types";

/** Whether the account is a platform administrator and no other enabled human administrator exists. */
async function isLastAdministrator(db: Db, uid: string): Promise<boolean> {
  const user = await db.selectFrom("users").where("uid", "=", uid).select(["admin"]).executeTakeFirst();
  if (user?.admin !== true) return false;
  const other = await db
    .selectFrom("users")
    .where("uid", "!=", uid)
    .where("admin", "=", true)
    .where((eb) => eb.or([eb("disabled", "is", null), eb("disabled", "=", false)]))
    .where("service_account_app_id", "is", null)
    .select("uid")
    .limit(1)
    .executeTakeFirst();
  return other === undefined;
}

/**
 * What stops the account from being deleted, in a fixed order (an empty
 * list: nothing). Checked when the deletion is scheduled and again by the
 * scheduled job, which leaves a blocked request pending:
 * - `last_administrator`: deleting it would leave the deployment without an
 *   administrator;
 * - `sole_owner_of_organizations`: organizations with other members would
 *   be left without an owner. Organizations the account is the only member
 *   of are not a blocker: they are deleted with it.
 */
export async function getAccountDeletionBlockers(db: Db, uid: string): Promise<AccountDeletionBlocker[]> {
  // One after the other: the scheduled job runs this inside its transaction.
  const lastAdministrator: boolean = await isLastAdministrator(db, uid);
  const memberships = await listAccountOrganizationMemberships(db, uid);
  const blockers: AccountDeletionBlocker[] = [];
  if (lastAdministrator) {
    blockers.push({ code: "last_administrator" });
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
