import type { MfaEnrolledFactor, MfaProof } from "@schemavaults/auth-common";

/**
 * The second factor the account deletion dialog asks for. The dialog
 * offers an authenticator code (when the account has a TOTP factor) and a
 * recovery code; passkey proofs are accepted by `DELETE /api/me` but not
 * offered here.
 */
export type AccountDeletionMfaMode = "totp" | "recovery_code";

export const TOTP_CODE_PATTERN = /^\d{6}$/u;
export const MIN_RECOVERY_CODE_LENGTH = 8;

/** The verified authenticator-app factor a code is checked against, if any. */
export function findTotpFactorId(factors: readonly MfaEnrolledFactor[] | undefined): string | null {
  return factors?.find((factor) => factor.factor_type === "totp")?.factor_id ?? null;
}

/** The mode the dialog opens in: the authenticator code when there is one. */
export function defaultAccountDeletionMfaMode(totp_factor_id: string | null): AccountDeletionMfaMode {
  return totp_factor_id ? "totp" : "recovery_code";
}

/**
 * The `mfa_proof` to send, or null while the input cannot be one yet
 * (the confirm button stays disabled).
 */
export function buildAccountDeletionMfaProof(input: {
  mode: AccountDeletionMfaMode;
  totp_factor_id: string | null;
  totp_code: string;
  recovery_code: string;
}): MfaProof | null {
  if (input.mode === "totp") {
    const code: string = input.totp_code.trim();
    if (!input.totp_factor_id || !TOTP_CODE_PATTERN.test(code)) return null;
    return { type: "totp", factor_id: input.totp_factor_id, code };
  }
  const recovery_code: string = input.recovery_code.trim();
  if (recovery_code.length < MIN_RECOVERY_CODE_LENGTH) return null;
  return { type: "recovery_code", recovery_code };
}
