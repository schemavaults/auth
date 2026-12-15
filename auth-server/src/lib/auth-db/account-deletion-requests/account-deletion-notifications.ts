import "server-only";
import { REQUEST_COLUMNS, toAccountDeletionRequest, type Db } from "./shared";
import type { AccountDeletionRequest } from "./types";

/** A pending request whose e-mail was not accepted yet, with its account's address and names. */
export interface AccountDeletionRequestAwaitingNotification extends AccountDeletionRequest {
  email: string;
  display_name: string | null;
  first_name: string | null;
}

/**
 * Pending, not-yet-due requests whose e-mail the mail server has not
 * accepted, oldest first. Disabled accounts are left out (they cannot sign
 * in to manage the request; the job leaves their requests pending).
 */
export async function listAccountDeletionRequestsAwaitingNotification(
  db: Db,
  { now, limit }: { now: number; limit: number },
): Promise<readonly AccountDeletionRequestAwaitingNotification[]> {
  const rows = await db
    .selectFrom("account_deletion_requests as r")
    .innerJoin("users as u", "u.uid", "r.uid")
    .where("r.notification_sent_at", "is", null)
    .where("r.scheduled_for", ">", now)
    .where((eb) => eb.or([eb("u.disabled", "is", null), eb("u.disabled", "=", false)]))
    .select(REQUEST_COLUMNS.map((column) => `r.${column}` as const))
    .select(["u.email", "u.display_name", "u.first_name"])
    .orderBy("r.requested_at", "asc")
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    ...toAccountDeletionRequest(row),
    email: row.email,
    display_name: row.display_name ?? null,
    first_name: row.first_name ?? null,
  }));
}
