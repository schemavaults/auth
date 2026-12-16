import "server-only";
import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

/**
 * Deletes the audit events that happened before `before_ms` (Unix epoch
 * ms), from every user's and organization's log; returns how many were
 * deleted. Used by the retention job (`/api/admin/logs/purge-expired`).
 */
export async function deleteAuditEventsBefore(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  before_ms: number,
): Promise<number> {
  const result = await db
    .deleteFrom("audit_events")
    .where("created_at", "<", before_ms)
    .executeTakeFirst();

  return Number(result.numDeletedRows ?? 0);
}

export default deleteAuditEventsBefore;
