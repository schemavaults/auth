import "server-only";

import type {
  OrganizationID,
  OrganizationMembershipRoleType,
} from "@schemavaults/auth-common";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

/** The change would leave the organization without an owner. */
export class LastOrganizationOwnerError extends Error {
  public constructor() {
    super("Cannot demote the last owner of an organization!");
    this.name = "LastOrganizationOwnerError";
  }
}

/** The user holds no membership row in the organization. */
export class OrganizationMembershipNotFoundError extends Error {
  public constructor(organization_id: OrganizationID, uid: string) {
    super(`No membership found for user '${uid}' in organization '${organization_id}'`);
    this.name = "OrganizationMembershipNotFoundError";
  }
}

/**
 * Sets a member's role, refusing to demote the organization's last owner.
 *
 * The last-owner check and the write share one transaction, which first
 * locks the organization's owner rows (`SELECT ... FOR UPDATE`). Two owners
 * demoting each other at the same moment would otherwise both count two
 * owners and leave the organization with none. With the lock, the second
 * demotion waits for the first to commit; Postgres then re-checks each
 * locked row's latest version, so an owner demoted meanwhile no longer
 * matches and the count is the one left after the first demotion. The rows
 * are locked in uid order so these transactions never deadlock each other.
 *
 * Promotions take no lock: they cannot lower the owner count.
 *
 * Runs in the caller's transaction when given one. Input validation,
 * system organizations and authorization are the caller's.
 */
export async function updateOrganizationMemberRole(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  organization_id: OrganizationID,
  uid: string,
  new_role: OrganizationMembershipRoleType,
): Promise<void> {
  const writeRole = async (trx: Kysely<AuthDatabase>): Promise<void> => {
    if (new_role !== "owner") {
      const owners = await trx
        .selectFrom("organization_membership_roles")
        .where("organization_id", "=", organization_id)
        .where("role", "=", "owner")
        .select("uid")
        .orderBy("uid")
        .forUpdate()
        .execute();
      const isCurrentlyOwner: boolean = owners.some((owner) => owner.uid === uid);
      if (isCurrentlyOwner && owners.length <= 1) {
        throw new LastOrganizationOwnerError();
      }
    }

    const result = await trx
      .updateTable("organization_membership_roles")
      .set({ role: new_role })
      .where("organization_id", "=", organization_id)
      .where("uid", "=", uid)
      .executeTakeFirst();
    if (!result || result.numUpdatedRows === BigInt(0)) {
      throw new OrganizationMembershipNotFoundError(organization_id, uid);
    }
  };

  // Kysely throws on nested .transaction() calls, so only open one when the
  // caller is not already in one.
  if (db.isTransaction) {
    await writeRole(db);
  } else {
    await db.transaction().execute(writeRole);
  }
}

export default updateOrganizationMemberRole;
