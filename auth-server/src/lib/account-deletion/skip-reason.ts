import "server-only";
import { getAccountDeletionBlockers } from "./blockers";
import type { Db } from "./organization-memberships";
import type { AccountDeletionSkipReason } from "./types";

/**
 * Why the scheduled job leaves the account's due request pending, or null
 * when it deletes the account: `account_disabled` when the account is
 * disabled (an administrator's hold wins over the user's request),
 * otherwise the first blocker's code. The job and the daily admin report
 * both ask this, so the report says what the job does.
 */
export async function getAccountDeletionSkipReason(
  db: Db,
  { uid, disabled }: { uid: string; disabled: boolean },
): Promise<AccountDeletionSkipReason | null> {
  if (disabled) return "account_disabled";
  const [blocker] = await getAccountDeletionBlockers(db, uid);
  return blocker ? blocker.code : null;
}
