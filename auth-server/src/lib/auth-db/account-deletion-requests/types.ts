/** A pending account deletion request, with its BIGINT columns as numbers. */
export interface AccountDeletionRequest {
  request_id: string;
  uid: string;
  requested_at: number;
  scheduled_for: number;
  grace_period_days: number;
  notification_sent_at: number | null;
}
