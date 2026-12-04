import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createFakePasswordResetDb, type FakeTables } from "./test-password-reset-db";
import { updateUserPassword } from "./update-user-password";

const UID = "6e08f6ed-9b7e-46c8-b4bb-4109e0da1357";
const OTHER_UID = "0b5c8a3e-2f4d-4b8e-9c1a-7d6e5f4a3b2c";
const OLD_PASSWORD_ROW = { uid: UID, password: "old-password-hash", password_hash_version: 3, created_at: 1 };
const EARLIER_USE = 1_700_000_000_000;

beforeEach(() => {
  process.env.PRIVATE_GLOBAL_PASSWORD_SALT = randomBytes(24).toString("hex");
  process.env.PRIVATE_PASSWORD_HASH_ROUNDS = "3";
  // Small argon2 cost so the suite stays fast.
  process.env.PRIVATE_ARGON2_MEMORY_KIB = "8192";
  process.env.PRIVATE_ARGON2_ITERATIONS = "2";
  process.env.PRIVATE_ARGON2_PARALLELISM = "1";
});

function seedTables(): FakeTables {
  const later: number = Date.now() + 60 * 60 * 1000;
  return {
    passwords: [{ ...OLD_PASSWORD_ROW }],
    password_reset_tokens: [
      { token_id: "link-1", uid: UID, token_hash: "h1", expires_at: later, used_at: null, created_at: 1 },
      { token_id: "link-2", uid: UID, token_hash: "h2", expires_at: later, used_at: null, created_at: 2 },
      { token_id: "link-used", uid: UID, token_hash: "h3", expires_at: later, used_at: EARLIER_USE, created_at: 3 },
      { token_id: "link-other", uid: OTHER_UID, token_hash: "h4", expires_at: later, used_at: null, created_at: 4 },
    ],
  };
}

function usedAt(tables: FakeTables, token_id: string): unknown {
  return tables.password_reset_tokens!.find((r) => r.token_id === token_id)!.used_at;
}

describe("updateUserPassword", () => {
  test("a password change ends the user's unused reset links in its own transaction", async () => {
    const fake = createFakePasswordResetDb(seedTables());

    await updateUserPassword(fake.db, UID, "ChangedPassword123!@#");

    expect(usedAt(fake.tables, "link-1")).toBeNumber();
    expect(usedAt(fake.tables, "link-2")).toBeNumber();
    expect(usedAt(fake.tables, "link-used")).toBe(EARLIER_USE);
    expect(usedAt(fake.tables, "link-other")).toBeNull();

    expect(fake.tables.passwords).toHaveLength(1);
    expect(fake.tables.passwords![0]!.password).not.toBe(OLD_PASSWORD_ROW.password);

    expect(fake.transactions).toEqual({ committed: 1, rolled_back: 0 });
    expect(fake.statements.map((s) => [s.kind, s.table, s.in_transaction])).toEqual([
      ["update", "password_reset_tokens", true],
      ["delete", "passwords", true],
      ["insert", "passwords", true],
    ]);
  });

  test("runs in the caller's transaction instead of opening a nested one", async () => {
    const fake = createFakePasswordResetDb(seedTables());

    await fake.db.transaction().execute((trx) => updateUserPassword(trx, UID, "ChangedPassword123!@#"));

    expect(fake.transactions).toEqual({ committed: 1, rolled_back: 0 });
    expect(fake.statements.every((s) => s.in_transaction)).toBe(true);
    expect(usedAt(fake.tables, "link-1")).toBeNumber();
  });

  test("a failed password write leaves the reset links and the old password in place", async () => {
    const fake = createFakePasswordResetDb(seedTables(), {
      beforeStatement(statement) {
        if (statement.kind === "insert" && statement.table === "passwords") {
          throw new Error("insert failed");
        }
      },
    });

    await expect(updateUserPassword(fake.db, UID, "ChangedPassword123!@#")).rejects.toThrow("insert failed");

    expect(fake.transactions).toEqual({ committed: 0, rolled_back: 1 });
    expect(usedAt(fake.tables, "link-1")).toBeNull();
    expect(usedAt(fake.tables, "link-2")).toBeNull();
    expect(fake.tables.passwords).toEqual([OLD_PASSWORD_ROW]);
  });
});
