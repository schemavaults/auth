import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type Redis from "ioredis";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { getAccountDeletionRequest, type AccountDeletionRequest } from "@/lib/auth-db/account-deletion-requests";
import loadAccountDeletionSettings from "@/lib/config/account-deletion-settings";
import { getAccountDeletionBlockers } from "./blockers";
import { getAccountDeletionImpact } from "./impact";
import type { AccountDeletionRequestView, AccountDeletionStatus } from "./types";

/** A pending request as the API answers it. */
export function toAccountDeletionRequestView(request: AccountDeletionRequest): AccountDeletionRequestView {
  return {
    request_id: request.request_id,
    requested_at: request.requested_at,
    scheduled_for: request.scheduled_for,
    grace_period_days: request.grace_period_days,
    notification_sent: request.notification_sent_at !== null,
  };
}

/**
 * The account's deletion status as `GET /api/me/account-deletion` answers
 * it and the `/account/deletion` page preloads it: the settings, the
 * pending request, what stops a deletion and what one would delete.
 */
export async function loadAccountDeletionStatus(
  db: Kysely<AuthDatabase>,
  uid: string,
  redis?: Redis,
): Promise<AccountDeletionStatus> {
  const [settings, request, blockers, impact] = await Promise.all([
    loadAccountDeletionSettings(db, redis),
    getAccountDeletionRequest(db, uid),
    getAccountDeletionBlockers(db, uid),
    getAccountDeletionImpact(db, uid),
  ]);
  return {
    enabled: settings.enabled,
    grace_period_days: settings.grace_period_days,
    request: request ? toAccountDeletionRequestView(request) : null,
    blockers,
    impact,
  };
}

export default loadAccountDeletionStatus;
