import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

/**
 * Deletes the USER_EMAIL_LOG rows of e-mails sent (or attempted) before
 * `before_ms` (Unix epoch ms), for every user; returns how many were
 * deleted. Used by the retention job (`/api/admin/logs/purge-expired`).
 */
export async function deleteUserEmailLogEntriesBefore(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  before_ms: number,
): Promise<number> {
  const result = await db
    .deleteFrom("user_email_log")
    .where("created_at", "<", before_ms)
    .executeTakeFirst();

  return Number(result.numDeletedRows ?? 0);
}

export default deleteUserEmailLogEntriesBefore;
