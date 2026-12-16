import "server-only";
import { listAccountOrganizationMemberships, type Db } from "./organization-memberships";
import type { AccountDeletionImpact } from "./types";

/**
 * What deleting the account deletes besides it (see `deleteUser()`):
 * organizations it is the only member of (with their apps and API
 * servers), its memberships of the others, and the apps and API servers it
 * owns itself, which cascade through `owner_uid`.
 */
export async function getAccountDeletionImpact(db: Db, uid: string): Promise<AccountDeletionImpact> {
  const [memberships, apps, apiServers] = await Promise.all([
    listAccountOrganizationMemberships(db, uid),
    db
      .selectFrom("apps")
      .where("owner_type", "=", "user")
      .where("owner_uid", "=", uid)
      .select((eb) => eb.fn.countAll<string | number>().as("count"))
      .executeTakeFirst(),
    db
      .selectFrom("api_servers")
      .where("owner_type", "=", "user")
      .where("owner_uid", "=", uid)
      .select((eb) => eb.fn.countAll<string | number>().as("count"))
      .executeTakeFirst(),
  ]);
  return {
    organizations_deleted: memberships
      .filter((membership) => membership.other_members === 0)
      .map(({ organization_id, organization_name }) => ({ organization_id, organization_name })),
    organization_memberships_removed: memberships.filter((membership) => membership.other_members > 0).length,
    owned_apps_deleted: Number(apps?.count ?? 0),
    owned_api_servers_deleted: Number(apiServers?.count ?? 0),
  };
}
