import { describe, expect, test } from "bun:test";
import {
  LastOrganizationOwnerError,
  OrganizationMembershipNotFoundError,
  updateOrganizationMemberRole,
} from "./update-organization-member-role";

const ORG = "acme";
const OTHER_ORG = "globex";
const OWNER_A = "0b5c8a3e-2f4d-4b8e-9c1a-7d6e5f4a3b2c";
const OWNER_B = "6e08f6ed-9b7e-46c8-b4bb-4109e0da1357";
const MEMBER = "9f1d2c3b-4a5e-4f60-8b7a-1c2d3e4f5a6b";

interface Row {
  organization_id: string;
  uid: string;
  role: string;
}

/**
 * A stand-in for the slice of Kysely the module uses. It records each
 * statement as a short SQL-like string (so a test can see the owner rows
 * are locked `FOR UPDATE` in uid order before the write) and keeps a
 * snapshot to restore when a transaction throws.
 */
function createFakeDb(initial: Row[]) {
  let rows: Row[] = initial.map((r) => ({ ...r }));
  const statements: { sql: string; in_transaction: boolean }[] = [];
  const transactions = { committed: 0, rolled_back: 0 };

  function handle(in_transaction: boolean): unknown {
    const builder = (verb: string, table: string) => {
      const where: [keyof Row, unknown][] = [];
      const clauses: string[] = [];
      let values: Partial<Row> = {};
      const matching = (): Row[] => rows.filter((r) => where.every(([c, v]) => r[c] === v));
      const record = (): void => {
        const filters = `where ${where.map(([c]) => c).join(", ")}`;
        statements.push({ sql: [verb, table, filters, ...clauses].join(" "), in_transaction });
      };
      const b = {
        where(column: keyof Row, op: string, value: unknown) {
          if (op !== "=") throw new Error(`fake db: unsupported operator '${op}'`);
          where.push([column, value]);
          return b;
        },
        select(column: string) {
          verb = `select ${column} from`;
          return b;
        },
        orderBy(column: string) {
          clauses.push(`order by ${column}`);
          return b;
        },
        forUpdate() {
          clauses.push("for update");
          return b;
        },
        set(v: Partial<Row>) {
          values = v;
          clauses.unshift(`set ${Object.keys(v).join(", ")}`);
          return b;
        },
        async execute() {
          record();
          return matching().map((r) => ({ uid: r.uid }));
        },
        async executeTakeFirst() {
          record();
          const updated = matching();
          for (const r of updated) Object.assign(r, values);
          return { numUpdatedRows: BigInt(updated.length) };
        },
      };
      return b;
    };

    return {
      isTransaction: in_transaction,
      selectFrom: (table: string) => builder("select", table),
      updateTable: (table: string) => builder("update", table),
      transaction() {
        if (in_transaction) throw new Error("fake db: nested transactions are not supported (nor by Kysely)");
        return {
          async execute<T>(fn: (trx: unknown) => Promise<T>): Promise<T> {
            const snapshot = rows.map((r) => ({ ...r }));
            try {
              const result = await fn(handle(true));
              transactions.committed += 1;
              return result;
            } catch (e: unknown) {
              rows = snapshot;
              transactions.rolled_back += 1;
              throw e;
            }
          },
        };
      },
    };
  }

  return {
    db: handle(false) as never,
    statements,
    transactions,
    roleOf: (organization_id: string, uid: string) =>
      rows.find((r) => r.organization_id === organization_id && r.uid === uid)?.role,
  };
}

const LOCK_OWNER_ROWS =
  "select uid from organization_membership_roles where organization_id, role order by uid for update";
const WRITE_ROLE = "update organization_membership_roles where organization_id, uid set role";

function seed(): Row[] {
  return [
    { organization_id: ORG, uid: OWNER_A, role: "owner" },
    { organization_id: ORG, uid: OWNER_B, role: "owner" },
    { organization_id: ORG, uid: MEMBER, role: "member" },
    // Another organization's owner never counts towards ORG's owners.
    { organization_id: OTHER_ORG, uid: MEMBER, role: "owner" },
  ];
}

describe("updateOrganizationMemberRole", () => {
  test("a demotion locks the organization's owner rows, in uid order, before writing, in one transaction", async () => {
    const fake = createFakeDb(seed());

    await updateOrganizationMemberRole(fake.db, ORG, OWNER_B, "member");

    expect(fake.roleOf(ORG, OWNER_B)).toBe("member");
    expect(fake.statements).toEqual([
      { sql: LOCK_OWNER_ROWS, in_transaction: true },
      { sql: WRITE_ROLE, in_transaction: true },
    ]);
    expect(fake.transactions).toEqual({ committed: 1, rolled_back: 0 });
  });

  test("refuses to demote the last owner, without writing", async () => {
    const fake = createFakeDb(seed());
    await updateOrganizationMemberRole(fake.db, ORG, OWNER_B, "member");

    const refusal = updateOrganizationMemberRole(fake.db, ORG, OWNER_A, "member");

    await expect(refusal).rejects.toBeInstanceOf(LastOrganizationOwnerError);
    // The API handler maps this message to its 400 response.
    await expect(refusal).rejects.toThrow("Cannot demote the last owner of an organization!");
    expect(fake.roleOf(ORG, OWNER_A)).toBe("owner");
    expect(fake.statements.slice(2)).toEqual([{ sql: LOCK_OWNER_ROWS, in_transaction: true }]);
    expect(fake.transactions).toEqual({ committed: 1, rolled_back: 1 });
  });

  test("a member can still be set to member while one owner is left", async () => {
    const fake = createFakeDb(seed().filter((r) => r.uid !== OWNER_B));

    await updateOrganizationMemberRole(fake.db, ORG, MEMBER, "member");

    expect(fake.roleOf(ORG, OWNER_A)).toBe("owner");
    expect(fake.transactions).toEqual({ committed: 1, rolled_back: 0 });
  });

  test("a promotion takes no lock: it cannot lower the owner count", async () => {
    const fake = createFakeDb(seed());

    await updateOrganizationMemberRole(fake.db, ORG, MEMBER, "owner");

    expect(fake.roleOf(ORG, MEMBER)).toBe("owner");
    expect(fake.statements).toEqual([{ sql: WRITE_ROLE, in_transaction: true }]);
  });

  test("a user without a membership row is OrganizationMembershipNotFoundError", async () => {
    const fake = createFakeDb(seed());
    const stranger = "11111111-2222-4333-8444-555555555555";

    const refusal = updateOrganizationMemberRole(fake.db, ORG, stranger, "member");

    await expect(refusal).rejects.toBeInstanceOf(OrganizationMembershipNotFoundError);
    // The API handler maps this message to its 404 response.
    await expect(refusal).rejects.toThrow("No membership found");
    expect(fake.transactions).toEqual({ committed: 0, rolled_back: 1 });
  });

  test("runs in the caller's transaction instead of opening a nested one", async () => {
    const fake = createFakeDb(seed());

    await (fake.db as { transaction(): { execute(fn: (trx: never) => Promise<void>): Promise<void> } })
      .transaction()
      .execute((trx) => updateOrganizationMemberRole(trx, ORG, OWNER_B, "member"));

    expect(fake.transactions).toEqual({ committed: 1, rolled_back: 0 });
    expect(fake.statements.every((s) => s.in_transaction)).toBe(true);
    expect(fake.roleOf(ORG, OWNER_B)).toBe("member");
  });
});
