import type { Insertable, Selectable, Updateable } from "@schemavaults/dbh";

/**
 * ACCOUNT_DELETION_REQUESTS (migration 00062): an account whose owner
 * scheduled its deletion. A row is a pending request: cancelling deletes
 * it, and deleting the account cascades it away.
 */
export interface AccountDeletionRequestsTable {
  request_id: string;
  /** One pending request per account (UNIQUE). */
  uid: string;
  /** Unix epoch milliseconds. */
  requested_at: number;
  /** End of the grace period (Unix epoch milliseconds). */
  scheduled_for: number;
  /** The grace period the request was made with (a snapshot of the setting). */
  grace_period_days: number;
  /** SHA-256 hex digest of the e-mailed cancellation token (never the token). */
  cancel_token_hash: string;
  /** When the mail server accepted the e-mail; null until it did. */
  notification_sent_at: number | null;
}

export type AccountDeletionRequestRow = Selectable<AccountDeletionRequestsTable>;
export type NewAccountDeletionRequestRow = Insertable<AccountDeletionRequestsTable>;
export type AccountDeletionRequestRowUpdate = Updateable<AccountDeletionRequestsTable>;
