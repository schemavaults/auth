import { ExpiredLogsPurgeResult } from "@/lib/api/domain-schemas/admin";
import { defineScheduledJobOperations } from "@/lib/api/scheduled-job-operations";
import { ErrorResponse } from "@/lib/api/schemas";
import { PURGE_EXPIRED_LOGS_ROUTE, purgeExpiredLogsHandler } from "./purge-handler";

const description =
  "Applies the retention periods of the security and error logs: deletes the audit log events older than `audit_events_retention_days` days, the captured server errors (`/admin/errors`) older than `server_errors_retention_days` days and the e-mail log entries older than `user_email_log_retention_days` days (each 180 by default; a log whose setting is 0 is left alone), and reports how many rows of each were deleted. " +
  "While `log_rollups_enabled` is on, the days about to be deleted are first counted into the anonymized log rollups (`/api/admin/logs/roll-up`); a failed roll-up is recorded and does not stop the purge. " +
  "Client error reports have their own retention job (`/api/admin/client-errors/purge-expired`). A log that cannot be purged makes the run answer 500 after the others were purged.";

// GET: the scheduled job (cron secret only); POST: platform administrators (session only).
export const { viaGet: purgeExpiredLogsViaGet, viaPost: purgeExpiredLogsViaPost } = defineScheduledJobOperations({
  path: PURGE_EXPIRED_LOGS_ROUTE,
  summary: "Apply the log retention periods",
  description,
  result: {
    description: "The expired rows were deleted; `data` counts them per log",
    schema: ExpiredLogsPurgeResult,
  },
  failure: { description: "A log's expired rows could not be deleted (the others were)", schema: ErrorResponse },
  run: ({ context, uid }) => purgeExpiredLogsHandler({ db: context.db, uid }),
});
