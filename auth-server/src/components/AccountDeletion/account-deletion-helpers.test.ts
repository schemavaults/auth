import { describe, expect, test } from "bun:test";
import {
  buildAccountDeletionMfaProof,
  defaultAccountDeletionMfaMode,
  findTotpFactorId,
} from "./account-deletion-mfa-proof";
import { parseAccountDeletionResponse } from "./request-account-deletion";

const TOTP_FACTOR = "0b5c8a3e-2f4d-4b8e-9c1a-7d6e5f4a3b2c";
const PASSKEY_FACTOR = "6e08f6ed-9b7e-46c8-b4bb-4109e0da1357";

describe("findTotpFactorId / defaultAccountDeletionMfaMode", () => {
  test("picks the authenticator-app factor", () => {
    const factors = [
      { factor_id: PASSKEY_FACTOR, factor_type: "webauthn" as const },
      { factor_id: TOTP_FACTOR, factor_type: "totp" as const },
    ];
    expect(findTotpFactorId(factors)).toBe(TOTP_FACTOR);
    expect(defaultAccountDeletionMfaMode(TOTP_FACTOR)).toBe("totp");
  });

  test("falls back to a recovery code without an authenticator app", () => {
    expect(findTotpFactorId([{ factor_id: PASSKEY_FACTOR, factor_type: "webauthn" }])).toBeNull();
    expect(findTotpFactorId(undefined)).toBeNull();
    expect(defaultAccountDeletionMfaMode(null)).toBe("recovery_code");
  });
});

describe("buildAccountDeletionMfaProof", () => {
  const base = { totp_factor_id: TOTP_FACTOR, totp_code: "", recovery_code: "" };

  test("a six-digit code for the authenticator factor", () => {
    expect(buildAccountDeletionMfaProof({ ...base, mode: "totp", totp_code: " 123456 " })).toEqual({
      type: "totp",
      factor_id: TOTP_FACTOR,
      code: "123456",
    });
  });

  test("no proof from an incomplete code or without a factor", () => {
    expect(buildAccountDeletionMfaProof({ ...base, mode: "totp", totp_code: "12345" })).toBeNull();
    expect(buildAccountDeletionMfaProof({ ...base, mode: "totp", totp_code: "12345a" })).toBeNull();
    expect(
      buildAccountDeletionMfaProof({ ...base, mode: "totp", totp_factor_id: null, totp_code: "123456" }),
    ).toBeNull();
  });

  test("a recovery code, trimmed", () => {
    expect(buildAccountDeletionMfaProof({ ...base, mode: "recovery_code", recovery_code: " abcd-efgh " })).toEqual({
      type: "recovery_code",
      recovery_code: "abcd-efgh",
    });
    expect(buildAccountDeletionMfaProof({ ...base, mode: "recovery_code", recovery_code: "short" })).toBeNull();
  });
});

describe("parseAccountDeletionResponse", () => {
  test("a deleted account lists the organizations deleted with it", () => {
    expect(
      parseAccountDeletionResponse(200, {
        success: true,
        message: "Your account was deleted.",
        data: { deleted_uid: TOTP_FACTOR, deleted_organization_ids: ["solo"] },
      }),
    ).toEqual({ ok: true, deleted_organization_ids: ["solo"] });
  });

  test("a refusal keeps the server's code, message and organizations", () => {
    expect(
      parseAccountDeletionResponse(409, {
        success: false,
        error: "sole_owner_of_shared_organizations",
        message: "You are the only owner…",
        organizations: [{ organization_id: "shared", name: "Shared" }, { bogus: true }],
      }),
    ).toEqual({
      ok: false,
      status: 409,
      error: "sole_owner_of_shared_organizations",
      message: "You are the only owner…",
      organizations: [{ organization_id: "shared", name: "Shared" }],
    });
  });

  test("an unreadable answer still yields a message", () => {
    expect(parseAccountDeletionResponse(500, null)).toEqual({
      ok: false,
      status: 500,
      error: null,
      message: "Request failed with status 500",
      organizations: [],
    });
  });
});
