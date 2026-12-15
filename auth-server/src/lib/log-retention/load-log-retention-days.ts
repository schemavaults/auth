import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { ServerSettingsRegistry } from "@/lib/auth-db/server-settings";
import type { LogRetentionDays } from "./retained-logs";

/**
 * Reads the three log retention settings from the database (no Redis
 * cache: the daily job wants the value an administrator saved last).
 * Throws when they cannot be read.
 */
export async function loadLogRetentionDays(db: Kysely<AuthDatabase>): Promise<LogRetentionDays> {
  const registry = new ServerSettingsRegistry(db);
  const [audit_events, server_errors, user_email_log] = await Promise.all([
    registry.getSetting("audit_events_retention_days"),
    registry.getSetting("server_errors_retention_days"),
    registry.getSetting("user_email_log_retention_days"),
  ]);
  return { audit_events, server_errors, user_email_log };
}

export default loadLogRetentionDays;
