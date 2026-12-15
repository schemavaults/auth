import { describe, expect, test } from "bun:test";
import {
  ACCOUNT_DELETION_REFUSAL_ERRORS,
  evaluateAccountDeletion,
  getAccountDeletionRefusal,
  isAccountDeletionEmailConfirmed,
  type AccountDeletionMembership,
  type AccountDeletionSnapshot,
} from "./policy";

function membership(
  organization_id: string,
  role: string,
  other_member_count: number,
  other_owner_count: number,
): AccountDeletionMembership {
  return {
    organization_id,
    organization_name: `${organization_id} name`,
    role,
    other_member_count,
    other_owner_count,
  };
}

function snapshot(overrides: Partial<AccountDeletionSnapshot> = {}): AccountDeletionSnapshot {
  return { memberships: [], is_platform_admin: false, other_platform_admin_count: 0, ...overrides };
}

describe("evaluateAccountDeletion", () => {
  test("an account without organizations may be deleted", () => {
    expect(evaluateAccountDeletion(snapshot())).toEqual({
      allowed: true,
      organizations_deleted: [],
      organizations_blocking: [],
      last_platform_administrator: false,
    });
  });

  test("organizations where the user is the only member are deleted with the account", () => {
    const preview = evaluateAccountDeletion(
      snapshot({ memberships: [membership("solo-b", "owner", 0, 0), membership("solo-a", "member", 0, 0)] }),
    );
    expect(preview.allowed).toBe(true);
    expect(preview.organizations_deleted).toEqual([
      { organization_id: "solo-a", name: "solo-a name" },
      { organization_id: "solo-b", name: "solo-b name" },
    ]);
    expect(preview.organizations_blocking).toEqual([]);
  });

  test("the only owner of an organization with other members is refused", () => {
    const preview = evaluateAccountDeletion(snapshot({ memberships: [membership("shared", "owner", 2, 0)] }));
    expect(preview.allowed).toBe(false);
    expect(preview.organizations_blocking).toEqual([{ organization_id: "shared", name: "shared name" }]);
    expect(preview.organizations_deleted).toEqual([]);
  });

  test("an owner who shares ownership may leave", () => {
    const preview = evaluateAccountDeletion(snapshot({ memberships: [membership("shared", "owner", 2, 1)] }));
    expect(preview.allowed).toBe(true);
    expect(preview.organizations_blocking).toEqual([]);
    expect(preview.organizations_deleted).toEqual([]);
  });

  test("a plain member of a shared organization may leave, whoever owns it", () => {
    for (const other_owner_count of [0, 1]) {
      const preview = evaluateAccountDeletion(
        snapshot({ memberships: [membership("shared", "member", 3, other_owner_count)] }),
      );
      expect(preview.allowed).toBe(true);
      expect(preview.organizations_blocking).toEqual([]);
    }
  });

  test("the last platform administrator is refused", () => {
    const preview = evaluateAccountDeletion(snapshot({ is_platform_admin: true, other_platform_admin_count: 0 }));
    expect(preview.allowed).toBe(false);
    expect(preview.last_platform_administrator).toBe(true);
  });

  test("an administrator may leave while another one remains", () => {
    const preview = evaluateAccountDeletion(snapshot({ is_platform_admin: true, other_platform_admin_count: 1 }));
    expect(preview.allowed).toBe(true);
    expect(preview.last_platform_administrator).toBe(false);
  });

  test("other administrators do not matter to a user who is not one", () => {
    expect(evaluateAccountDeletion(snapshot({ other_platform_admin_count: 0 })).last_platform_administrator).toBe(
      false,
    );
  });

  test("lists deleted and blocking organizations side by side", () => {
    const preview = evaluateAccountDeletion(
      snapshot({
        memberships: [
          membership("solo", "owner", 0, 0),
          membership("shared", "owner", 1, 0),
          membership("co-owned", "owner", 1, 1),
        ],
      }),
    );
    expect(preview.allowed).toBe(false);
    expect(preview.organizations_deleted.map((o) => o.organization_id)).toEqual(["solo"]);
    expect(preview.organizations_blocking.map((o) => o.organization_id)).toEqual(["shared"]);
  });
});

describe("getAccountDeletionRefusal", () => {
  test("no refusal when the deletion is allowed", () => {
    expect(getAccountDeletionRefusal(evaluateAccountDeletion(snapshot()))).toBeNull();
  });

  test("names the organizations left without an owner", () => {
    const refusal = getAccountDeletionRefusal(
      evaluateAccountDeletion(snapshot({ memberships: [membership("shared", "owner", 1, 0)] })),
    );
    expect(refusal?.error).toBe(ACCOUNT_DELETION_REFUSAL_ERRORS.soleOwner);
    expect(refusal && "organizations" in refusal ? refusal.organizations : null).toEqual([
      { organization_id: "shared", name: "shared name" },
    ]);
    expect(refusal?.message).toContain("shared name (shared)");
  });

  test("refuses the last platform administrator", () => {
    const refusal = getAccountDeletionRefusal(evaluateAccountDeletion(snapshot({ is_platform_admin: true })));
    expect(refusal?.error).toBe(ACCOUNT_DELETION_REFUSAL_ERRORS.lastPlatformAdministrator);
  });

  test("reports ownerless organizations before the administrator rule", () => {
    const refusal = getAccountDeletionRefusal(
      evaluateAccountDeletion(
        snapshot({ is_platform_admin: true, memberships: [membership("shared", "owner", 1, 0)] }),
      ),
    );
    expect(refusal?.error).toBe(ACCOUNT_DELETION_REFUSAL_ERRORS.soleOwner);
  });
});

describe("isAccountDeletionEmailConfirmed", () => {
  test("accepts the account's address in any letter case, with surrounding spaces", () => {
    expect(isAccountDeletionEmailConfirmed("jane@example.com", "jane@example.com")).toBe(true);
    expect(isAccountDeletionEmailConfirmed("  Jane@Example.COM ", "jane@example.com")).toBe(true);
    expect(isAccountDeletionEmailConfirmed("jane@example.com", "Jane@Example.com")).toBe(true);
  });

  test("refuses any other address", () => {
    expect(isAccountDeletionEmailConfirmed("jane@example.org", "jane@example.com")).toBe(false);
    expect(isAccountDeletionEmailConfirmed("jane.doe@example.com", "jane@example.com")).toBe(false);
    expect(isAccountDeletionEmailConfirmed("", "jane@example.com")).toBe(false);
    expect(isAccountDeletionEmailConfirmed("   ", "jane@example.com")).toBe(false);
  });

  test("refuses when the account has no address to compare with", () => {
    expect(isAccountDeletionEmailConfirmed("", "")).toBe(false);
  });
});
