import { describe, expect, test } from "bun:test";
import {
  claimableInvitationAddress,
  invitationInviteeKind,
  inviteeByEmail,
  mayRespondToInvitation,
  type InvitationResponder,
} from "./invitation-invitee";

const ALICE: InvitationResponder = {
  uid: "11111111-1111-4111-8111-111111111111",
  email: "alice@example.com",
  email_verified: true,
};
const BOB_UID = "22222222-2222-4222-8222-222222222222";

describe("inviteeByEmail", () => {
  test("stores the address the way accounts are looked up", () => {
    expect(inviteeByEmail("  Alice@Example.COM ")).toEqual({ kind: "email", email: "alice@example.com" });
  });
});

describe("invitationInviteeKind", () => {
  test("an invitation carrying an address was made out to that address", () => {
    expect(invitationInviteeKind({ invitee_email: "alice@example.com" })).toBe("email");
  });

  test("an invitation without one (also every row older than migration 00061) was made out to a user id", () => {
    expect(invitationInviteeKind({ invitee_email: null })).toBe("uid");
  });
});

describe("claimableInvitationAddress", () => {
  test("is the account's address once it is verified", () => {
    expect(claimableInvitationAddress({ email: "Alice@Example.com", email_verified: true })).toBe("alice@example.com");
  });

  test("an unverified address claims nothing: anyone can register one they do not own", () => {
    expect(claimableInvitationAddress({ email: "alice@example.com", email_verified: false })).toBeNull();
  });
});

describe("mayRespondToInvitation", () => {
  test("an invitation by user id belongs to that account, verified or not", () => {
    const invitation = { invitee_uid: ALICE.uid, invitee_email: null };
    expect(mayRespondToInvitation(invitation, ALICE)).toBe(true);
    expect(mayRespondToInvitation(invitation, { ...ALICE, email_verified: false })).toBe(true);
    expect(mayRespondToInvitation(invitation, { ...ALICE, uid: BOB_UID })).toBe(false);
  });

  test("an unanswered invitation by address belongs to the account that verified the address", () => {
    const invitation = { invitee_uid: null, invitee_email: "alice@example.com" };
    expect(mayRespondToInvitation(invitation, ALICE)).toBe(true);
    expect(mayRespondToInvitation(invitation, { ...ALICE, email: "ALICE@example.com" })).toBe(true);
    expect(mayRespondToInvitation(invitation, { ...ALICE, uid: BOB_UID, email: "bob@example.com" })).toBe(false);
  });

  test("an account that registered the address without verifying it is not the invitee", () => {
    const invitation = { invitee_uid: null, invitee_email: "alice@example.com" };
    expect(mayRespondToInvitation(invitation, { ...ALICE, email_verified: false })).toBe(false);
  });

  test("an answered invitation by address stays with the account that answered it", () => {
    const invitation = { invitee_uid: BOB_UID, invitee_email: "alice@example.com" };
    expect(mayRespondToInvitation(invitation, ALICE)).toBe(false);
    expect(mayRespondToInvitation(invitation, { uid: BOB_UID, email: "bob@example.com", email_verified: true })).toBe(
      true,
    );
  });

  test("an invitation naming nobody (which the schema forbids) belongs to nobody", () => {
    expect(mayRespondToInvitation({ invitee_uid: null, invitee_email: null }, ALICE)).toBe(false);
  });
});
