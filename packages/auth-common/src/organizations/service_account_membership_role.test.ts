import { describe, expect, test } from "bun:test";
import {
  isServiceAccountOrganizationMembershipRole,
  serviceAccountOrganizationMembershipRoleSchema,
  serviceAccountOrganizationMembershipRoles,
} from "./service_account_membership_role";

describe("service account organization membership roles", () => {
  test("only member can be held by a service account", () => {
    expect(serviceAccountOrganizationMembershipRoles).toEqual(["member"]);
    expect(isServiceAccountOrganizationMembershipRole("member")).toBe(true);
    expect(serviceAccountOrganizationMembershipRoleSchema.safeParse("member").success).toBe(true);
  });

  test("owner, the virtual admin role and anything else are refused", () => {
    for (const role of ["owner", "admin", "", "Member", null, undefined, 1]) {
      expect(isServiceAccountOrganizationMembershipRole(role)).toBe(false);
      expect(serviceAccountOrganizationMembershipRoleSchema.safeParse(role).success).toBe(false);
    }
  });
});
