import { describe, expect, test } from "bun:test";
import type { OrganizationID } from "@schemavaults/auth-common";
import type { OrganizationInvitationWithUserData } from "@/lib/auth-db/organizations";
import {
  toOrganizationInvitationListEntry,
  toOrganizationInvitationResource,
} from "./organization-invitation-resource";

const INVITEE_UID = "22222222-2222-4222-8222-222222222222";

function row(overrides: Partial<OrganizationInvitationWithUserData>): OrganizationInvitationWithUserData {
  return {
    invitation_id: "33333333-3333-4333-8333-333333333333",
    organization_id: "acme-inc" as OrganizationID,
    inviter_uid: "11111111-1111-4111-8111-111111111111",
    invitee_uid: null,
    invitee_email: null,
    status: "pending",
    created_at: 1_700_000_000_000,
    expires_at: 1_700_600_000_000,
    responded_at: null,
    inviter_email: "owner@example.com",
    invitee_account_email_verified: null,
    ...overrides,
  };
}

describe("toOrganizationInvitationResource", () => {
  test("an invitation by user id names the account and no address", () => {
    const resource = toOrganizationInvitationResource(row({ invitee_uid: INVITEE_UID }));
    expect(resource.invitee_uid).toBe(INVITEE_UID);
    expect("invitee_email" in resource).toBe(false);
  });

  test("an invitation by e-mail address names the address and no account", () => {
    const resource = toOrganizationInvitationResource(row({ invitee_email: "alice@example.com" }));
    expect(resource.invitee_email).toBe("alice@example.com");
    expect("invitee_uid" in resource).toBe(false);
  });

  test("an answered invitation by address still names no account", () => {
    // Accepting or declining binds the row to the account that answered.
    const resource = toOrganizationInvitationResource(
      row({ invitee_email: "alice@example.com", invitee_uid: INVITEE_UID, status: "declined", responded_at: 1 }),
    );
    expect(resource.invitee_email).toBe("alice@example.com");
    expect("invitee_uid" in resource).toBe(false);
    expect(JSON.stringify(resource)).not.toContain(INVITEE_UID);
  });

  test("returns the invitation's own columns only", () => {
    expect(toOrganizationInvitationResource(row({ invitee_uid: INVITEE_UID }))).toEqual({
      invitation_id: "33333333-3333-4333-8333-333333333333",
      organization_id: "acme-inc" as OrganizationID,
      inviter_uid: "11111111-1111-4111-8111-111111111111",
      invitee_uid: INVITEE_UID,
      status: "pending",
      created_at: 1_700_000_000_000,
      expires_at: 1_700_600_000_000,
      responded_at: null,
    });
  });
});

describe("toOrganizationInvitationListEntry", () => {
  test("an invitation by user id says whether the invitee verified their address", () => {
    const unverified = toOrganizationInvitationListEntry(
      row({ invitee_uid: INVITEE_UID, invitee_account_email_verified: false }),
    );
    expect(unverified.invitee_email_verified).toBe(false);
    expect(unverified.inviter_email).toBe("owner@example.com");
    const verified = toOrganizationInvitationListEntry(
      row({ invitee_uid: INVITEE_UID, invitee_account_email_verified: true }),
    );
    expect(verified.invitee_email_verified).toBe(true);
  });

  test("an invitation by e-mail address looks the same with and without an account behind it", () => {
    const unclaimed = toOrganizationInvitationListEntry(row({ invitee_email: "alice@example.com" }));
    const answered = toOrganizationInvitationListEntry(
      row({ invitee_email: "alice@example.com", invitee_uid: INVITEE_UID, invitee_account_email_verified: true }),
    );
    expect(Object.keys(answered).sort()).toEqual(Object.keys(unclaimed).sort());
    expect("invitee_email_verified" in unclaimed).toBe(false);
    expect("invitee_uid" in answered).toBe(false);
  });
});
