import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type Redis from "ioredis";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { ServerSettingsRegistry } from "@/lib/auth-db/server-settings";

export interface AccountDeletionSettings {
  /** `allow_account_self_deletion`: whether users may schedule their account's deletion. */
  enabled: boolean;
  /** `account_deletion_grace_period_days`: the grace period of new requests. */
  grace_period_days: number;
}

/** The administrator-controlled settings of self-service account deletion (cached in Redis when given). */
export async function loadAccountDeletionSettings(
  db: Kysely<AuthDatabase>,
  redis?: Redis,
): Promise<AccountDeletionSettings> {
  const registry = new ServerSettingsRegistry(db, undefined, redis);
  const [enabled, grace_period_days] = await Promise.all([
    registry.getSetting("allow_account_self_deletion"),
    registry.getSetting("account_deletion_grace_period_days"),
  ]);
  return { enabled, grace_period_days };
}

export default loadAccountDeletionSettings;
