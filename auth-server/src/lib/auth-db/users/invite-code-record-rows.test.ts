import { describe, expect, test } from "bun:test";
import {
  type InviteCodeRecordRow,
  parseInviteCodeRecordRow,
} from "./invite-code-record-rows";

const ADMIN_UID = "0b9c1d39-3f5b-4f63-9f2e-8a4f6c1e2d3a";

/** A row as the Postgres driver returns it: BIGINT columns as strings. */
const activeRow: InviteCodeRecordRow = {
  invite_code: "WELCOME-2025",
  created_at: "1735689600000",
  max_uses: "10",
  description: "Launch campaign",
  created_by: ADMIN_UID,
  revoked_at: null,
  revoked_by: null,
};

describe("parseInviteCodeRecordRow", () => {
  test("a code that was never revoked has no revocation fields", () => {
    expect(parseInviteCodeRecordRow(activeRow)).toEqual({
      invite_code: "WELCOME-2025",
      created_at: 1_735_689_600_000,
      max_uses: 10,
      description: "Launch campaign",
      created_by: ADMIN_UID,
    });
  });

  test("a revoked code carries when and by whom, max_uses unchanged", () => {
    expect(
      parseInviteCodeRecordRow({
        ...activeRow,
        revoked_at: "1735776000000",
        revoked_by: ADMIN_UID,
      }),
    ).toEqual({
      invite_code: "WELCOME-2025",
      created_at: 1_735_689_600_000,
      max_uses: 10,
      description: "Launch campaign",
      created_by: ADMIN_UID,
      revoked_at: 1_735_776_000_000,
      revoked_by: ADMIN_UID,
    });
  });

  test("a revocation by a since-deleted administrator keeps revoked_at only", () => {
    const record = parseInviteCodeRecordRow({
      ...activeRow,
      revoked_at: 1_735_776_000_000,
      revoked_by: null,
    });
    expect(record.revoked_at).toBe(1_735_776_000_000);
    expect("revoked_by" in record).toBe(false);
  });

  test("NULL or empty optional columns are left out", () => {
    const record = parseInviteCodeRecordRow({
      ...activeRow,
      created_at: 1_735_689_600_000,
      max_uses: 1,
      description: "",
      created_by: null,
    });
    expect(record).toEqual({
      invite_code: "WELCOME-2025",
      created_at: 1_735_689_600_000,
      max_uses: 1,
    });
  });

  test("throws on a row that is not a valid invite code record", () => {
    expect(() => parseInviteCodeRecordRow({ ...activeRow, max_uses: "0" })).toThrow();
    expect(() => parseInviteCodeRecordRow({ ...activeRow, invite_code: "bad!" })).toThrow();
    expect(() =>
      parseInviteCodeRecordRow({ ...activeRow, revoked_at: "1735776000000", revoked_by: "not-a-uid" }),
    ).toThrow();
  });
});
