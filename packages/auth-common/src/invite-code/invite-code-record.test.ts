import { describe, expect, test } from "bun:test";
import { inviteCodeDefinitionSchema } from "./invite-code-definition";
import {
  inviteCodeRecordSchema,
  isInviteCodeRevoked,
  type InviteCodeRecord,
} from "./invite-code-record";

const ADMIN_UID = "0b9c1d39-3f5b-4f63-9f2e-8a4f6c1e2d3a";

const definition = {
  invite_code: "WELCOME-2025",
  created_at: 1_735_689_600_000,
  max_uses: 10,
  description: "Launch campaign",
  created_by: ADMIN_UID,
};

describe("inviteCodeRecordSchema", () => {
  test("accepts an invite code that was never revoked", () => {
    const parsed = inviteCodeRecordSchema.safeParse(definition);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(definition);
  });

  test("accepts a revoked invite code, with or without who revoked it", () => {
    const revoked = { ...definition, revoked_at: 1_735_776_000_000, revoked_by: ADMIN_UID };
    expect(inviteCodeRecordSchema.safeParse(revoked).success).toBe(true);

    // The administrator's account was deleted since (revoked_by set to NULL).
    const { revoked_by, ...revokedByDeletedAdmin } = revoked;
    void revoked_by;
    expect(inviteCodeRecordSchema.safeParse(revokedByDeletedAdmin).success).toBe(true);
  });

  test("stays strict: unknown fields and malformed revocation fields are refused", () => {
    expect(inviteCodeRecordSchema.safeParse({ ...definition, revoked: true }).success).toBe(false);
    expect(inviteCodeRecordSchema.safeParse({ ...definition, revoked_at: -1 }).success).toBe(false);
    expect(inviteCodeRecordSchema.safeParse({ ...definition, revoked_at: "1735776000000" }).success).toBe(false);
    expect(
      inviteCodeRecordSchema.safeParse({ ...definition, revoked_at: 1_735_776_000_000, revoked_by: "not-a-uid" }).success,
    ).toBe(false);
  });

  test("the definition that creates a code cannot carry revocation fields", () => {
    expect(inviteCodeDefinitionSchema.safeParse(definition).success).toBe(true);
    expect(inviteCodeDefinitionSchema.safeParse({ ...definition, revoked_at: 1_735_776_000_000 }).success).toBe(false);
    expect(inviteCodeDefinitionSchema.safeParse({ ...definition, revoked_by: ADMIN_UID }).success).toBe(false);
  });
});

describe("isInviteCodeRevoked", () => {
  test("revoked_at marks a revocation", () => {
    const active: InviteCodeRecord = definition;
    expect(isInviteCodeRevoked(active)).toBe(false);
    expect(isInviteCodeRevoked({ ...active, revoked_at: 1_735_776_000_000 })).toBe(true);
  });
});
