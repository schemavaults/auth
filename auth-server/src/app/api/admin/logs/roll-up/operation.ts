import { LogRollUpResult } from "@/lib/api/domain-schemas/admin";
import { defineScheduledJobOperations } from "@/lib/api/scheduled-job-operations";
import { ErrorResponse } from "@/lib/api/schemas";
import { ROLL_UP_LOGS_ROUTE, rollUpLogsHandler } from "./roll-up-handler";

const description =
  "Keeps anonymized daily counts of the audit log, the captured server errors, the e-mail log and the client error reports, so they outlive the logs' retention periods. " +
  "For each log, every finished UTC day not rolled up yet (oldest first, at most 90 days a log per run) is counted by event type, outcome, app, browser family, error name, route pattern and the like, with the number of events and of distinct people; " +
  "no account id, e-mail address, IP address or message is kept, and any group of fewer than `log_rollup_min_group_size` people (5 by default) loses its finer details or is counted only in the day's total. " +
  "Then, when `log_rollup_sync_url` is set and PRIVATE_LOG_ROLLUP_SYNC_SECRET is configured, each day not pushed yet is POSTed there as signed JSON. " +
  "Does nothing while `log_rollups_enabled` is off. The counts are read back at `GET /api/admin/logs/rollups`. A log that cannot be rolled up, or a failed push, makes the run answer 500.";

// GET: the scheduled job (cron secret only); POST: platform administrators (session only).
export const { viaGet: rollUpLogsViaGet, viaPost: rollUpLogsViaPost } = defineScheduledJobOperations({
  path: ROLL_UP_LOGS_ROUTE,
  summary: "Roll up the logs into anonymized daily counts",
  description,
  result: {
    description: "The finished days were rolled up (and pushed); `data` says what was done per log",
    schema: LogRollUpResult,
  },
  failure: { description: "A log could not be rolled up, or the push failed", schema: ErrorResponse },
  run: ({ context, uid }) => rollUpLogsHandler({ db: context.db, uid }),
});
