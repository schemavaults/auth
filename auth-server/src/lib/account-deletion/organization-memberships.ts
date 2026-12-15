import "server-only";
import { getHardcodedOrgs } from "@schemavaults/auth-common";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

export type Db = Kysely<AuthDatabase> | Transaction<AuthDatabase>;

/** One organization the account belongs to, and who else does. */
export interface AccountOrganizationMembership {
  organization_id: string;
  organization_name: string;
  /** Whether the account holds the `owner` role in it. */
  is_owner: boolean;
  /** Members other than the account (membership rows; service accounts are not among them). */
  other_members: number;
  /** Owners other than the account. */
  other_owners: number;
}

/**
 * The organizations the account is a member of (real membership rows,
 * never the hardcoded system organizations), with their other members:
 * what the blockers and the impact summary of a deletion are built from.
 * Organizations without another member are the ones `deleteUser()` deletes
 * with the account.
 */
export async function listAccountOrganizationMemberships(
  db: Db,
  uid: string,
): Promise<readonly AccountOrganizationMembership[]> {
  const own = await db
    .selectFrom("organization_membership_roles as m")
    .innerJoin("organizations as o", "o.organization_id", "m.organization_id")
    .where("m.uid", "=", uid)
    .select(["m.organization_id", "m.role", "o.name"])
    .execute();
  const hardcoded: ReadonlySet<string> = new Set(getHardcodedOrgs().map((org) => org.organization_id));
  const memberships = new Map<string, AccountOrganizationMembership>();
  for (const row of own) {
    if (hardcoded.has(row.organization_id)) continue;
    const existing = memberships.get(row.organization_id);
    memberships.set(row.organization_id, {
      organization_id: row.organization_id,
      organization_name: row.name,
      is_owner: (existing?.is_owner ?? false) || row.role === "owner",
      other_members: 0,
      other_owners: 0,
    });
  }
  if (memberships.size === 0) return [];

  const others = await db
    .selectFrom("organization_membership_roles")
    .where("organization_id", "in", [...memberships.keys()])
    .where("uid", "!=", uid)
    .select(["organization_id", "uid", "role"])
    .execute();
  const members = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  for (const row of others) {
    const add = (map: Map<string, Set<string>>): void => {
      const set = map.get(row.organization_id) ?? new Set<string>();
      set.add(row.uid);
      map.set(row.organization_id, set);
    };
    add(members);
    if (row.role === "owner") add(owners);
  }
  return [...memberships.values()]
    .map((membership) => ({
      ...membership,
      other_members: members.get(membership.organization_id)?.size ?? 0,
      other_owners: owners.get(membership.organization_id)?.size ?? 0,
    }))
    .sort((a, b) => a.organization_name.localeCompare(b.organization_name));
}
