import "server-only";
import { assertUid, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

export interface CreateAccountDeletionRequestParams {
  uid: string;
  requested_at: number;
  scheduled_for: number;
  grace_period_days: number;
  /** SHA-256 hex digest of the cancellation token (`hashToken()`). */
  cancel_token_hash: string;
}

/**
 * Inserts a pending deletion request. Throws a unique violation
 * (`isUniqueViolation()`) when the account already has one.
 */
export async function createAccountDeletionRequest(
  db: Db,
  params: CreateAccountDeletionRequestParams,
): Promise<AccountDeletionRequest> {
  assertUid(params.uid);
  const request_id: string = crypto.randomUUID();
  await db
    .insertInto("account_deletion_requests")
    .values({
      request_id,
      uid: params.uid,
      requested_at: params.requested_at,
      scheduled_for: params.scheduled_for,
      grace_period_days: params.grace_period_days,
      cancel_token_hash: params.cancel_token_hash,
      notification_sent_at: null,
    })
    .execute();
  return toAccountDeletionRequest({
    request_id,
    uid: params.uid,
    requested_at: params.requested_at,
    scheduled_for: params.scheduled_for,
    grace_period_days: params.grace_period_days,
    notification_sent_at: null,
  });
}
