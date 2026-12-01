import { describe, expect, test } from "bun:test";
import {
  describeInviteCodeRevocation,
  type InviteCodeRevocation,
  revokeInviteCodeEndpoint,
  type RevokeInviteCodeFetch,
  sendRevokeInviteCodeRequest,
} from "./revoke-invite-code";

const ADMIN_UID = "0b9c1d39-3f5b-4f63-9f2e-8a4f6c1e2d3a";

const revokedRecord = {
  invite_code: "WELCOME-2025",
  created_at: 1_735_689_600_000,
  max_uses: 10,
  revoked_at: 1_735_776_000_000,
  revoked_by: ADMIN_UID,
};

function respondWith(status: number, body: unknown): {
  fetchImpl: RevokeInviteCodeFetch;
  calls: { input: string; init: RequestInit }[];
} {
  const calls: { input: string; init: RequestInit }[] = [];
  const fetchImpl: RevokeInviteCodeFetch = async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
}

describe("revokeInviteCodeEndpoint", () => {
  test("is the code's admin endpoint", () => {
    expect(revokeInviteCodeEndpoint("WELCOME-2025")).toBe(
      "/api/admin/invite-codes/WELCOME-2025",
    );
  });
});

describe("sendRevokeInviteCodeRequest", () => {
  test("sends DELETE with the session cookie and yields the revocation", async () => {
    const { fetchImpl, calls } = respondWith(200, {
      success: true,
      message: "Revoked",
      data: { invite_code: revokedRecord, already_revoked: false, usage_count: 3 },
    });

    const revocation = await sendRevokeInviteCodeRequest("WELCOME-2025", fetchImpl);

    expect(calls).toEqual([
      {
        input: "/api/admin/invite-codes/WELCOME-2025",
        init: { method: "DELETE", credentials: "include" },
      },
    ]);
    expect(revocation).toEqual({
      invite_code: revokedRecord,
      already_revoked: false,
      usage_count: 3,
    });
  });

  test("throws the server's message when it refuses", async () => {
    const { fetchImpl } = respondWith(404, {
      success: false,
      message: "Invite code not found",
    });
    await expect(
      sendRevokeInviteCodeRequest("WELCOME-2025", fetchImpl),
    ).rejects.toThrow("Invite code not found");
  });

  test("names the status when the refusal has no message", async () => {
    const fetchImpl: RevokeInviteCodeFetch = async () =>
      new Response("<html>Bad gateway</html>", { status: 502 });
    await expect(
      sendRevokeInviteCodeRequest("WELCOME-2025", fetchImpl),
    ).rejects.toThrow("response status 502");
  });

  test("throws on a success response it cannot parse", async () => {
    const { fetchImpl } = respondWith(200, {
      success: true,
      data: { invite_code: { invite_code: "WELCOME-2025" }, already_revoked: false, usage_count: 0 },
    });
    await expect(
      sendRevokeInviteCodeRequest("WELCOME-2025", fetchImpl),
    ).rejects.toThrow("Failed to parse");
  });
});

describe("describeInviteCodeRevocation", () => {
  const revocation = (usage_count: number, already_revoked = false): InviteCodeRevocation => ({
    invite_code: revokedRecord,
    already_revoked,
    usage_count,
  });

  test("reports how many accounts registered with the code", () => {
    expect(describeInviteCodeRevocation(revocation(0))).toEqual({
      title: "Invite code revoked",
      description:
        "'WELCOME-2025' can no longer be used to register. No account was registered with it.",
    });
    expect(describeInviteCodeRevocation(revocation(1)).description).toContain(
      "The 1 account registered with it is not affected",
    );
    expect(describeInviteCodeRevocation(revocation(4)).description).toContain(
      "The 4 accounts registered with it are not affected",
    );
  });

  test("says nothing changed for a code revoked before", () => {
    expect(describeInviteCodeRevocation(revocation(2, true))).toEqual({
      title: "Invite code already revoked",
      description: "'WELCOME-2025' had already been revoked; nothing changed.",
    });
  });
});
