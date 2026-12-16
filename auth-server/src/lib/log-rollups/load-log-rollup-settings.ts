import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { ServerSettingsRegistry } from "@/lib/auth-db/server-settings";

export interface LogRollupSettings {
  enabled: boolean;
  min_group_size: number;
  /** Empty when the push is off. */
  sync_url: string;
}

/**
 * Reads the three log roll-up settings from the database (no Redis cache:
 * the daily job wants the values an administrator saved last). Throws
 * when they cannot be read.
 */
export async function loadLogRollupSettings(db: Kysely<AuthDatabase>): Promise<LogRollupSettings> {
  const registry = new ServerSettingsRegistry(db);
  const [enabled, min_group_size, sync_url] = await Promise.all([
    registry.getSetting("log_rollups_enabled"),
    registry.getSetting("log_rollup_min_group_size"),
    registry.getSetting("log_rollup_sync_url"),
  ]);
  return { enabled, min_group_size, sync_url: sync_url.trim() };
}

export default loadLogRollupSettings;
