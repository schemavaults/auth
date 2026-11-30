import { describe, expect, test } from "bun:test";
import { revokeDelegatedTokensIssuedToClientApp } from "./revoke-delegated-tokens-issued-to-client-app";

const APP_ID = "e2e-third-party-app";
const ALICE = "55555555-5555-4555-8555-555555555555";
const BOB = "66666666-6666-4666-8666-666666666666";
const NOW = 1_700_000_000_000;

interface IssuedRow {
  jti: string;
  uid: string;
  expires_at: number | string;
}

/**
 * Records the SELECT on issued_tokens (selectFrom → leftJoin → select →
 * where… → execute) and the INSERT into token_revocations (insertInto →
 * values → onConflict → execute) that the function issues.
 */
function fakeDb(issued: IssuedRow[]) {
  const selects: { table: string; leftJoin: unknown[][]; columns: unknown; where: unknown[][] }[] = [];
  const inserts: { table: string; values: unknown }[] = [];
  const db = {
    selectFrom(table: string) {
      const select = { table, leftJoin: [] as unknown[][], columns: undefined as unknown, where: [] as unknown[][] };
      selects.push(select);
      const builder = {
        leftJoin(...args: unknown[]) {
          select.leftJoin.push(args);
          return builder;
        },
        select(columns: unknown) {
          select.columns = columns;
          return builder;
        },
        where(...args: unknown[]) {
          select.where.push(args);
          return builder;
        },
        async execute() {
          return issued;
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
  };
  return { db: db as never, selects, inserts };
}

describe("revokeDelegatedTokensIssuedToClientApp", () => {
  test("revokes the app's unexpired, not yet revoked delegated tokens of every user, immediately", async () => {
    const fake = fakeDb([
      { jti: "11111111-1111-4111-8111-111111111111", uid: ALICE, expires_at: NOW + 5_000 },
      // bigint columns can come back as strings
      { jti: "22222222-2222-4222-8222-222222222222", uid: BOB, expires_at: String(NOW + 9_000) },
    ]);

    const revoked = await revokeDelegatedTokensIssuedToClientApp(fake.db, APP_ID, NOW);

    expect(revoked).toBe(2);
    expect(fake.selects).toEqual([
      {
        table: "issued_tokens",
        leftJoin: [["token_revocations", "token_revocations.jti", "issued_tokens.jti"]],
        columns: ["issued_tokens.jti", "issued_tokens.uid", "issued_tokens.expires_at"],
        where: [
          ["issued_tokens.client_app_id", "=", APP_ID],
          // Only delegated tokens: the app's other tokens (its users'
          // own, its service account's client_credentials tokens) live on.
          ["issued_tokens.grant_type", "=", "token_exchange"],
          ["issued_tokens.expires_at", ">", NOW],
          ["token_revocations.jti", "is", null],
        ],
      },
    ]);
    expect(fake.inserts).toEqual([
      {
        table: "token_revocations",
        values: [
          {
            // Keyed by the token's user, so the row survives the
            // service account's deletion.
            jti: "11111111-1111-4111-8111-111111111111",
            uid: ALICE,
            expires_at: NOW + 5_000,
            revoked_at: NOW,
            reason: null,
          },
          {
            jti: "22222222-2222-4222-8222-222222222222",
            uid: BOB,
            expires_at: NOW + 9_000,
            revoked_at: NOW,
            reason: null,
          },
        ],
      },
    ]);
  });

  test("inserts nothing when no unexpired delegated token is tracked", async () => {
    const fake = fakeDb([]);
    expect(await revokeDelegatedTokensIssuedToClientApp(fake.db, APP_ID, NOW)).toBe(0);
    expect(fake.inserts).toEqual([]);
  });

  test("rejects a malformed app id before querying", async () => {
    const fake = fakeDb([]);
    await expect(revokeDelegatedTokensIssuedToClientApp(fake.db, "bad app id", NOW)).rejects.toThrow(TypeError);
    expect(fake.selects).toEqual([]);
  });
});
