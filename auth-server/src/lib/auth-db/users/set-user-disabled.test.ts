import { describe, expect, test } from "bun:test";
import { DISABLED_USER_TOKENS_VALID_AFTER } from "./is-token-iat-revoked";
import { setUserDisabled, UserNotFoundError } from "./set-user-disabled";

const UID = "55555555-5555-4555-8555-555555555555";
const SERVICE_ACCOUNT_APP_ID = "e2e-third-party-app";
const DELEGATED_JTI = "11111111-1111-4111-8111-111111111111";
const DELEGATED_TOKEN_USER = "22222222-2222-4222-8222-222222222222";

interface RecordedUpdate {
  table: string;
  set: Record<string, unknown>;
  where: unknown[][];
}

interface RecordedSelect {
  table: string;
  where: unknown[][];
}

/**
 * Records the UPDATEs setUserDisabled issues through the Kysely builder
 * chain (transaction → updateTable → set → where… → executeTakeFirst), the
 * SELECTs (the account's `service_account_app_id`, then the app's tracked
 * delegated tokens) and the INSERTs into token_revocations.
 */
function fakeDb(
  opts: {
    numUpdatedRows?: number;
    /** The account's `service_account_app_id` (null: a human account). */
    serviceAccountAppId?: string | null;
  } = {},
) {
  const updates: RecordedUpdate[] = [];
  const selects: RecordedSelect[] = [];
  const inserts: { table: string; values: unknown }[] = [];
  let transactions = 0;
  const trx = {
    selectFrom(table: string) {
      const select: RecordedSelect = { table, where: [] };
      selects.push(select);
      const builder = {
        leftJoin() {
          return builder;
        },
        select() {
          return builder;
        },
        where(...args: unknown[]) {
          select.where.push(args);
          return builder;
        },
        async executeTakeFirst() {
          return { service_account_app_id: opts.serviceAccountAppId ?? null };
        },
        async execute() {
          return [
            {
              jti: DELEGATED_JTI,
              uid: DELEGATED_TOKEN_USER,
              expires_at: Date.now() + 60_000,
            },
          ];
        },
      };
      return builder;
    },
    insertInto(table: string) {
      const insert = { table, values: undefined as unknown };
      inserts.push(insert);
      const builder = {
        values(values: unknown) {
          insert.values = values;
          return builder;
        },
        onConflict() {
          return builder;
        },
        async execute() {
          return [];
        },
      };
      return builder;
    },
    updateTable(table: string) {
      const update: RecordedUpdate = { table, set: {}, where: [] };
      updates.push(update);
      const builder = {
        set(values: Record<string, unknown>) {
          update.set = values;
          return builder;
        },
        where(...args: unknown[]) {
          update.where.push(args);
          return builder;
        },
        async executeTakeFirst() {
          return { numUpdatedRows: BigInt(opts.numUpdatedRows ?? 1) };
        },
      };
      return builder;
    },
  };
  const db = {
    transaction: () => ({
      execute: async <T>(fn: (t: typeof trx) => Promise<T>): Promise<T> => {
        transactions++;
        return await fn(trx);
      },
    }),
  };
  return {
    db: db as never,
    updates,
    selects,
    inserts,
    get transactions() {
      return transactions;
    },
  };
}

describe("setUserDisabled", () => {
  test("disabling pins the tokens_valid_after watermark in the same UPDATE", async () => {
    const fake = fakeDb();
    await setUserDisabled(fake.db, UID, true);

    expect(fake.transactions).toBe(1);
    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]).toEqual({
      table: "users",
      set: {
        disabled: true,
        tokens_valid_after: DISABLED_USER_TOKENS_VALID_AFTER,
      },
      where: [["uid", "=", UID]],
    });
  });

  test("disabling a human account revokes no delegated tokens", async () => {
    const fake = fakeDb({ serviceAccountAppId: null });
    await setUserDisabled(fake.db, UID, true);

    expect(fake.selects).toEqual([
      { table: "users", where: [["uid", "=", UID]] },
    ]);
    expect(fake.inserts).toEqual([]);
  });

  test("disabling a service account revokes the delegated tokens it acts in, in the same transaction", async () => {
    const fake = fakeDb({ serviceAccountAppId: SERVICE_ACCOUNT_APP_ID });
    await setUserDisabled(fake.db, UID, true);

    expect(fake.transactions).toBe(1);
    expect(fake.selects.map((select) => select.table)).toEqual([
      "users",
      "issued_tokens",
    ]);
    expect(fake.selects[1]!.where).toContainEqual([
      "issued_tokens.client_app_id",
      "=",
      SERVICE_ACCOUNT_APP_ID,
    ]);
    expect(fake.selects[1]!.where).toContainEqual([
      "issued_tokens.grant_type",
      "=",
      "token_exchange",
    ]);
    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0]!.table).toBe("token_revocations");
    expect(fake.inserts[0]!.values).toEqual([
      expect.objectContaining({
        jti: DELEGATED_JTI,
        // The token's user, not the service account.
        uid: DELEGATED_TOKEN_USER,
        reason: null,
      }),
    ]);
  });

  test("re-enabling a service account revokes nothing", async () => {
    const fake = fakeDb({ serviceAccountAppId: SERVICE_ACCOUNT_APP_ID });
    await setUserDisabled(fake.db, UID, false);

    expect(fake.selects).toEqual([]);
    expect(fake.inserts).toEqual([]);
  });

  test("re-enabling unpins a pinned watermark to the current time, in the same transaction", async () => {
    const fake = fakeDb();
    const before = Math.floor(Date.now() / 1000);
    await setUserDisabled(fake.db, UID, false);
    const after = Math.floor(Date.now() / 1000);

    expect(fake.transactions).toBe(1);
    expect(fake.updates).toHaveLength(2);
    expect(fake.updates[0]).toEqual({
      table: "users",
      set: { disabled: false },
      where: [["uid", "=", UID]],
    });

    const unpin = fake.updates[1]!;
    expect(unpin.table).toBe("users");
    // Only a pinned watermark moves: re-enabling an account that is not
    // disabled must not end its sessions.
    expect(unpin.where).toEqual([
      ["uid", "=", UID],
      ["tokens_valid_after", ">=", DISABLED_USER_TOKENS_VALID_AFTER],
    ]);
    const watermark = unpin.set.tokens_valid_after as number;
    expect(Object.keys(unpin.set)).toEqual(["tokens_valid_after"]);
    expect(watermark).toBeGreaterThanOrEqual(before);
    expect(watermark).toBeLessThanOrEqual(after);
    expect(watermark).toBeLessThan(DISABLED_USER_TOKENS_VALID_AFTER);
  });

  test("throws UserNotFoundError (and writes no watermark) for an unknown uid", async () => {
    for (const disabled of [true, false]) {
      const fake = fakeDb({ numUpdatedRows: 0 });
      await expect(setUserDisabled(fake.db, UID, disabled)).rejects.toBeInstanceOf(
        UserNotFoundError,
      );
      expect(fake.updates).toHaveLength(1);
    }
  });

  test("rejects a malformed uid before touching the database", async () => {
    const fake = fakeDb();
    await expect(setUserDisabled(fake.db, "not-a-uuid", true)).rejects.toThrow();
    expect(fake.transactions).toBe(0);
  });
});
