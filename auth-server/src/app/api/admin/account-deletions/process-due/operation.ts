import { ProcessDueAccountDeletionsResult } from "@/lib/api/domain-schemas/account-deletion";
import { defineScheduledJobOperations } from "@/lib/api/scheduled-job-operations";
import { ErrorResponse } from "@/lib/api/schemas";
import {
  PROCESS_DUE_ACCOUNT_DELETIONS_ROUTE,
  processDueAccountDeletionsHandler,
} from "./process-due-handler";

const description =
  "Deletes the accounts whose owners scheduled their deletion (`POST /api/me/account-deletion`) once the grace period ended, oldest first, with everything a deletion removes: the organizations the account was the only member of and the apps and API servers it owns. " +
  "Disabled accounts (`account_disabled`) and accounts something still blocks (`last_administrator`, `sole_owner_of_organizations`) are skipped and their requests stay pending. " +
  "Also retries, with a new cancellation link, the e-mails the mail server has not accepted yet (skipped while no mail server is configured).";

// GET: the scheduled job (cron secret only); POST: platform administrators (session only).
export const {
  viaGet: processDueAccountDeletionsViaGet,
  viaPost: processDueAccountDeletionsViaPost,
} = defineScheduledJobOperations({
  path: PROCESS_DUE_ACCOUNT_DELETIONS_ROUTE,
  summary: "Delete accounts whose deletion grace period ended",
  description,
  result: { description: "The due deletions were processed", schema: ProcessDueAccountDeletionsResult },
  failure: { description: "The due deletions could not be processed", schema: ErrorResponse },
  run: ({ context, uid }) => processDueAccountDeletionsHandler({ db: context.db, redis: context.redis, uid }),
});
