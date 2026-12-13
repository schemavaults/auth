import { describe, expect, test } from "bun:test";
import { invitationCreatedToast } from "./invitation-created-toast";

describe("invitationCreatedToast", () => {
  test("an invitation by e-mail address does not claim an account was reached", () => {
    const toast = invitationCreatedToast("email", { email: "teammate@example.com" });
    expect(toast.title).toBe("Invitation created");
    expect(toast.description).toContain("If teammate@example.com is the verified email address of an account");
    expect(toast.description).toContain("waits for them to register");
  });

  test("an invitation by user id names no address", () => {
    const uid = "22222222-2222-4222-8222-222222222222";
    const verified = invitationCreatedToast("uid", { uid, email_verified: true });
    expect(verified).toEqual({ title: "Invitation sent", description: "An invitation has been sent to this user." });
    const unverified = invitationCreatedToast("uid", { uid, email_verified: false });
    expect(unverified.description).toContain("has not verified their email address yet");
    // Even if an older server still returned one.
    const legacy = invitationCreatedToast("uid", { uid, email: "leaked@example.com", email_verified: false });
    expect(legacy.description).not.toContain("leaked@example.com");
  });

  test("copes with a response that carries no invitee", () => {
    expect(invitationCreatedToast("email", undefined).description).toContain("If that address is");
    expect(invitationCreatedToast("uid", undefined).title).toBe("Invitation sent");
  });
});
