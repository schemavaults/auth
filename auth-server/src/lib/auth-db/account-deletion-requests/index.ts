/**
 * Pending account deletion requests (ACCOUNT_DELETION_REQUESTS, migration
 * 00062). The cancellation token's digest never leaves these queries.
 *
 * One query per module; ./shared holds the private helpers.
 */

export type * from "./account-deletion-requests-table";
export type { AccountDeletionRequest } from "./types";

// One account's request
export { getAccountDeletionRequest } from "./get-account-deletion-request";
export { createAccountDeletionRequest } from "./create-account-deletion-request";
export type { CreateAccountDeletionRequestParams } from "./create-account-deletion-request";
export { deleteAccountDeletionRequest } from "./delete-account-deletion-request";
export { deleteAccountDeletionRequestByTokenHash } from "./delete-account-deletion-request-by-token-hash";
export { setAccountDeletionScheduledFor } from "./set-account-deletion-scheduled-for";

// The e-mail and its token
export { rotateAccountDeletionCancelToken } from "./rotate-account-deletion-cancel-token";
export { markAccountDeletionNotificationSent } from "./mark-account-deletion-notification-sent";
export { listAccountDeletionRequestsAwaitingNotification } from "./account-deletion-notifications";
export type { AccountDeletionRequestAwaitingNotification } from "./account-deletion-notifications";

// The scheduled job
export { listDueAccountDeletionRequests } from "./list-due-account-deletion-requests";
export type { DueAccountDeletionCursor } from "./list-due-account-deletion-requests";
export { lockDueAccountDeletionRequest } from "./lock-due-account-deletion-request";

// The daily admin report
export { countPendingAccountDeletionRequests } from "./count-pending-account-deletion-requests";
export type { PendingAccountDeletionRequestCounts } from "./count-pending-account-deletion-requests";
export { listPendingAccountDeletionRequests } from "./list-pending-account-deletion-requests";
export type { PendingAccountDeletionRequestWithAccount } from "./list-pending-account-deletion-requests";
