import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import { NextResponse } from "next/server";
import { processDueAccountDeletions } from "@/lib/account-deletion/process-due-account-deletions";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import captureServerException from "@/lib/captureServerException";
import type { RedisCache } from "@/lib/redis";

export const PROCESS_DUE_ACCOUNT_DELETIONS_ROUTE = "/api/admin/account-deletions/process-due";

export interface ProcessDueAccountDeletionsInputs {
  db: Kysely<AuthDatabase>;
  redis: RedisCache;
  /** The administrator who triggered the run; absent for the cron job. */
  uid?: string;
}

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/**
 * One run of the account deletion job, shared by the scheduled job's GET
 * (cron secret) and the administrators' POST (session), so both answer
 * with the same body.
 */
export async function processDueAccountDeletionsHandler({
  db,
  redis,
  uid,
}: ProcessDueAccountDeletionsInputs): Promise<Response> {
  try {
    const result = await processDueAccountDeletions({ db, redis });
    const message: string =
      `Deleted ${plural(result.deleted.length, "account")} whose deletion grace period ended, ` +
      `skipped ${result.skipped.length}, ${result.failed} failed, ` +
      `sent ${plural(result.notifications.sent, "email")} (${result.notifications.failed} failed).`;
    console.log(`[${PROCESS_DUE_ACCOUNT_DELETIONS_ROUTE}] ${message}`);
    return NextResponse.json({
      success: true,
      message,
      data: {
        deleted_accounts: result.deleted,
        skipped_accounts: result.skipped,
        failed: result.failed,
        notifications_sent: result.notifications.sent,
        notifications_failed: result.notifications.failed,
      },
    });
  } catch (e: unknown) {
    await captureServerException(db, e, {
      op_name: "process_due_account_deletions_handler.processDueAccountDeletions",
      route: PROCESS_DUE_ACCOUNT_DELETIONS_ROUTE,
      uid,
    });
    return NextResponse.json(
      { success: false, message: "Failed to process the due account deletions" },
      { status: 500 },
    );
  }
}
