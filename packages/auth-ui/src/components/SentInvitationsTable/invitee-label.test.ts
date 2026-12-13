import { describe, expect, test } from "bun:test";
import { inviteeLabel, inviteeSearchText } from "./invitee-label";

const UID = "3f0c1a52-6a0f-4a43-9c7e-2f5f0f6f9a11";

describe("inviteeLabel", () => {
  test("an invitation made out to an e-mail address is named by the address", () => {
    expect(inviteeLabel({ invitee_email: "alice@example.com" })).toBe("alice@example.com");
  });

  test("an invitation made out to a user id is named by the user id, never by an address", () => {
    expect(inviteeLabel({ invitee_uid: UID })).toBe(`user ${UID}`);
  });

  test("copes with an entry that names neither", () => {
    expect(inviteeLabel({})).toBe("the invitee");
    expect(inviteeLabel({ invitee_email: "" })).toBe("the invitee");
  });
});

describe("inviteeSearchText", () => {
  test("is the address or the user id, whichever the invitation was made out to", () => {
    expect(inviteeSearchText({ invitee_email: "alice@example.com" })).toBe("alice@example.com");
    expect(inviteeSearchText({ invitee_uid: UID })).toBe(UID);
    expect(inviteeSearchText({})).toBe("");
  });
});
