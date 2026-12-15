import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import isValidUuid from "@/lib/is-valid-uuid";
import type { AccountDeletionRequestRow } from "./account-deletion-requests-table";
import type { AccountDeletionRequest } from "./types";

/**
 * Helpers shared by this folder's queries (not re-exported from ./index):
 * BIGINT columns arrive as strings from the `pg` driver, and every query
 * validates its uid argument.
 */

export type Db = Kysely<AuthDatabase> | Transaction<AuthDatabase>;

/** Every column but the token digest, which never leaves the queries. */
export const REQUEST_COLUMNS = [
  "request_id",
  "uid",
  "requested_at",
  "scheduled_for",
  "grace_period_days",
  "notification_sent_at",
] as const;

export function toNumber(value: unknown): number {
  return typeof value === "string" ? parseInt(value, 10) : Number(value);
}

export function assertUid(uid: string): void {
  if (!isValidUuid(uid)) {
    throw new TypeError("Invalid uid: expected a valid UUID");
  }
}

export function toAccountDeletionRequest(
  row: Omit<AccountDeletionRequestRow, "cancel_token_hash">,
): AccountDeletionRequest {
  return {
    request_id: row.request_id,
    uid: row.uid,
    requested_at: toNumber(row.requested_at),
    scheduled_for: toNumber(row.scheduled_for),
    grace_period_days: toNumber(row.grace_period_days),
    notification_sent_at:
      row.notification_sent_at === null || row.notification_sent_at === undefined
        ? null
        : toNumber(row.notification_sent_at),
  };
}
