import "server-only";
import { hashToken } from "@/lib/auth-db/users/hash-token";

/** Bytes of randomness in a cancellation token (256 bits). */
const CANCEL_TOKEN_BYTES = 32;

export interface AccountDeletionCancelToken {
  /** The token the e-mail's link carries; never stored. */
  token: string;
  /** Its SHA-256 hex digest, the only form stored. */
  hash: string;
}

/**
 * Mints the single-use token of an e-mailed "Keep my account" link: 32
 * random bytes, base64url. 256 bits leave nothing to guess, so the token
 * gets a single SHA-256 pass (no salt, no slow hash) like the other
 * high-entropy tokens.
 */
export async function mintAccountDeletionCancelToken(): Promise<AccountDeletionCancelToken> {
  const bytes = new Uint8Array(CANCEL_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  const token: string = Buffer.from(bytes).toString("base64url");
  return { token, hash: await hashAccountDeletionCancelToken(token) };
}

export async function hashAccountDeletionCancelToken(token: string): Promise<string> {
  return hashToken(token);
}
