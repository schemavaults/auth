import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { verifyPassword } from "@/lib/hash_password";
import { hashToken } from "./hash-token";
import { createFakePasswordResetDb, type FakeRow, type FakeTables } from "./test-password-reset-db";
import { validateAndConsumePasswordResetToken } from "./validate-and-consume-password-reset-token";

const UID = "6e08f6ed-9b7e-46c8-b4bb-4109e0da1357";
const OTHER_UID = "0b5c8a3e-2f4d-4b8e-9c1a-7d6e5f4a3b2c";
const OLD_PASSWORD_HASH = "old-password-hash";
const EARLIER_USE = 1_700_000_000_000;

const LINK_A = "11111111-1111-4111-8111-111111111111";
const LINK_B = "22222222-2222-4222-8222-222222222222";
const LINK_EXPIRED = "33333333-3333-4333-8333-333333333333";
const LINK_USED = "44444444-4444-4444-8444-444444444444";
const LINK_OTHER_USER = "55555555-5555-4555-8555-555555555555";
const LINK_ISSUED_DURING_RACE = "66666666-6666-4666-8666-666666666666";

beforeEach(() => {
  process.env.PRIVATE_GLOBAL_PASSWORD_SALT = randomBytes(24).toString("hex");
  process.env.PRIVATE_PASSWORD_HASH_ROUNDS = "3";
  // Small argon2 cost so the suite stays fast.
  process.env.PRIVATE_ARGON2_MEMORY_KIB = "8192";
  process.env.PRIVATE_ARGON2_ITERATIONS = "2";
  process.env.PRIVATE_ARGON2_PARALLELISM = "1";
});

async function resetTokenRow(
  rawToken: string,
  uid: string,
  overrides: Partial<FakeRow> = {},
): Promise<FakeRow> {
  const now: number = Date.now();
  return {
    token_id: `id-${rawToken}`,
    uid,
    token_hash: await hashToken(rawToken),
    expires_at: now + 60 * 60 * 1000,
    used_at: null,
    created_at: now,
    ...overrides,
  };
}

async function seedTables(): Promise<FakeTables> {
  return {
    users: [
      { uid: UID, tokens_valid_after: 0 },
      { uid: OTHER_UID, tokens_valid_after: 0 },
    ],
    passwords: [
      { uid: UID, password: OLD_PASSWORD_HASH, password_hash_version: 3, created_at: 1 },
    ],
    password_reset_tokens: [
      await resetTokenRow(LINK_A, UID),
      await resetTokenRow(LINK_B, UID),
      await resetTokenRow(LINK_EXPIRED, UID, { expires_at: Date.now() - 1000 }),
      await resetTokenRow(LINK_USED, UID, { used_at: EARLIER_USE }),
      await resetTokenRow(LINK_OTHER_USER, OTHER_UID),
    ],
  };
}

function link(tables: FakeTables, rawToken: string): FakeRow {
  const row = tables.password_reset_tokens!.find((r) => r.token_id === `id-${rawToken}`);
  if (!row) throw new Error(`no reset token row for ${rawToken}`);
  return row;
}

function passwordRows(tables: FakeTables): FakeRow[] {
  return tables.passwords!.filter((r) => r.uid === UID);
}

describe("validateAndConsumePasswordResetToken", () => {
  test("consumes the presented link and every other unused link of the user, in the password transaction", async () => {
    const fake = createFakePasswordResetDb(await seedTables());

    const result = await validateAndConsumePasswordResetToken(fake.db, LINK_A, "NewPassword123!@#");

    expect(result?.uid).toBe(UID);
    const { tables } = fake;
    expect(link(tables, LINK_A).used_at).toBeNumber();
    expect(link(tables, LINK_B).used_at).toBeNumber();
    expect(link(tables, LINK_EXPIRED).used_at).toBeNumber();
    // A link used earlier keeps its own timestamp.
    expect(link(tables, LINK_USED).used_at).toBe(EARLIER_USE);
    // Another user's link is left alone.
    expect(link(tables, LINK_OTHER_USER).used_at).toBeNull();

    // One transaction, every write inside it.
    expect(fake.transactions).toEqual({ committed: 1, rolled_back: 0 });
    expect(fake.statements.every((s) => s.in_transaction)).toBe(true);

    // The links are consumed before the password row is touched (the lock
    // order every password change follows).
    const firstLinkUpdate = fake.statements.findIndex(
      (s) => s.kind === "update" && s.table === "password_reset_tokens",
    );
    const firstPasswordWrite = fake.statements.findIndex((s) => s.table === "passwords");
    expect(firstLinkUpdate).toBeGreaterThanOrEqual(0);
    expect(firstLinkUpdate).toBeLessThan(firstPasswordWrite);

    const [password] = passwordRows(tables);
    expect(passwordRows(tables)).toHaveLength(1);
    expect(
      await verifyPassword({
        uid: UID,
        password: "NewPassword123!@#",
        savedHash: password!.password as string,
        version: 3,
      }),
    ).toBe(true);
    expect(tables.users!.find((u) => u.uid === UID)!.tokens_valid_after).toBe(
      result!.tokens_valid_after,
    );
  });

  test("a second link fails after the first is used", async () => {
    const fake = createFakePasswordResetDb(await seedTables());

    expect(await validateAndConsumePasswordResetToken(fake.db, LINK_A, "FirstNewPass123!@#")).not.toBeNull();
    const passwordAfterFirstReset = passwordRows(fake.tables)[0]!.password;

    expect(await validateAndConsumePasswordResetToken(fake.db, LINK_B, "SecondNewPass456!@#")).toBeNull();
    expect(passwordRows(fake.tables)).toHaveLength(1);
    expect(passwordRows(fake.tables)[0]!.password).toBe(passwordAfterFirstReset);
  });

  test("the presented link cannot be reused", async () => {
    const fake = createFakePasswordResetDb(await seedTables());

    expect(await validateAndConsumePasswordResetToken(fake.db, LINK_A, "FirstNewPass123!@#")).not.toBeNull();
    expect(await validateAndConsumePasswordResetToken(fake.db, LINK_A, "SecondNewPass456!@#")).toBeNull();
  });

  test("losing the race rolls back: no password write, and a link issued meanwhile stays usable", async () => {
    const issuedDuringRace: FakeRow = await resetTokenRow(LINK_ISSUED_DURING_RACE, UID);
    let raced = false;
    const fake = createFakePasswordResetDb(await seedTables(), {
      // Between our SELECT and our consume UPDATE, another request redeems
      // link B (consuming A with it) and commits, and the user then asks for
      // a new link.
      beforeStatement(statement, tables) {
        if (raced || statement.kind !== "update" || statement.table !== "password_reset_tokens") return;
        raced = true;
        for (const row of tables.password_reset_tokens!) {
          if (row.uid === UID && row.used_at === null) row.used_at = EARLIER_USE;
        }
        tables.password_reset_tokens!.push(issuedDuringRace);
      },
    });

    const result = await validateAndConsumePasswordResetToken(fake.db, LINK_A, "NewPassword123!@#");

    expect(result).toBeNull();
    expect(fake.transactions).toEqual({ committed: 0, rolled_back: 1 });
    expect(link(fake.tables, LINK_ISSUED_DURING_RACE).used_at).toBeNull();
    expect(passwordRows(fake.tables)).toEqual([
      { uid: UID, password: OLD_PASSWORD_HASH, password_hash_version: 3, created_at: 1 },
    ]);
    expect(fake.statements.some((s) => s.table === "passwords")).toBe(false);
  });

  test("an unknown link changes nothing", async () => {
    const fake = createFakePasswordResetDb(await seedTables());

    const result = await validateAndConsumePasswordResetToken(
      fake.db,
      "77777777-7777-4777-8777-777777777777",
      "NewPassword123!@#",
    );

    expect(result).toBeNull();
    expect(fake.statements.filter((s) => s.kind !== "select")).toEqual([]);
    expect(link(fake.tables, LINK_A).used_at).toBeNull();
    expect(link(fake.tables, LINK_B).used_at).toBeNull();
  });

  test("an expired link changes nothing, and the user's other links stay usable", async () => {
    const fake = createFakePasswordResetDb(await seedTables());

    const result = await validateAndConsumePasswordResetToken(fake.db, LINK_EXPIRED, "NewPassword123!@#");

    expect(result).toBeNull();
    expect(fake.statements.filter((s) => s.kind !== "select")).toEqual([]);
    expect(link(fake.tables, LINK_A).used_at).toBeNull();
    expect(link(fake.tables, LINK_B).used_at).toBeNull();
  });
});
