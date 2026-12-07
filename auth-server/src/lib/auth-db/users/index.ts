// Class-based interface (backwards compatible)
export { UserRegistry } from "./user-registry";
export type { UserDocument } from "./user-registry";
export { userDocumentSchema } from "./parse-user-document";

// Standalone functional database scripts
export { getUserByEmail } from "./get-user-by-email";
export { getUserByUID } from "./get-user-by-uid";
export { listAllUsers } from "./list-all-users";
export { listUsersCreatedSince } from "./list-users-created-since";
export { listTopMostActiveUsersSince } from "./list-top-most-active-users-since";
export type { TopMostActiveUserRow, TopMostActiveUsers } from "./list-top-most-active-users-since";
export { parseUserDocument } from "./parse-user-document";
export { getPasswordHash, getPasswordRecord } from "./get-password-hash";
export { comparePassword } from "./compare-password";
export type { ComparePasswordResult } from "./compare-password";
export { upgradePasswordHash } from "./upgrade-password-hash";
export { generateAuthorizationCode } from "./generate-authorization-code";
export { validateAndConsumeAuthorizationCode } from "./validate-and-consume-authorization-code";
export { createInviteCode } from "./create-invite-code";
export { listAllInviteCodes } from "./list-all-invite-codes";
export { lockInviteCode } from "./lock-invite-code";
export { revokeInviteCode } from "./revoke-invite-code";
export type { RevokeInviteCodeResult } from "./revoke-invite-code";
export { isValidInviteCodeDefinition, areValidInviteCodeDefinitions } from "./validate-invite-code-definition";
export { promoteToAdmin } from "./promote-to-admin";
export { setUserDisabled, UserNotFoundError } from "./set-user-disabled";
export { updateUserProfile, UsernameTakenError } from "./update-user-profile";
export { deleteUser } from "./delete-user";
export type { DeleteUserResult } from "./delete-user";
export { createUser } from "./create-user";
export { InviteCodeExhaustedError, InviteCodeRevokedError } from "./invite-code-errors";
export { createPasswordResetToken } from "./create-password-reset-token";
export { validatePasswordResetToken } from "./validate-password-reset-token";
export { consumePasswordResetTokensForUser } from "./consume-password-reset-tokens-for-user";
export { updateUserPassword } from "./update-user-password";
export {
  validateAndConsumePasswordResetToken,
  type ConsumedPasswordResetToken,
} from "./validate-and-consume-password-reset-token";
export { invalidateAllTokensForUser } from "./invalidate-all-tokens-for-user";
export { getUserTokensValidAfter } from "./get-user-tokens-valid-after";
export { getUserAccountStatus, type UserAccountStatus } from "./get-user-account-status";
export { isTokenIatRevoked, tokensValidAfterRevokingAt } from "./is-token-iat-revoked";
export { createEmailVerificationToken } from "./create-email-verification-token";
export { validateEmailVerificationToken } from "./validate-email-verification-token";
export { consumeEmailVerificationToken } from "./consume-email-verification-token";
export { markEmailVerified } from "./mark-email-verified";
export { isUserEmailVerified } from "./is-user-email-verified";
export { validateAndConsumeEmailVerificationToken } from "./validate-and-consume-email-verification-token";

// Existing exports
export { loadUserData, userDocumentToUserData } from "./load-user-by-uid";
export { lookupInviteCode } from "./lookup-invite-code";
export { countInviteCodeUsages } from "./count-invite-code-usages";
export { default as doesSomeAdminUserExist } from "./does-some-admin-user-exist";

// Type exports
export type * from "./users-table";
export type * from "./deleted-user-uids-table";
export type * from "./passwords-table";
export type * from "./authorization-codes-table";
export type * from "./invite-codes-table";
export type * from "./invite-code-revocations-table";
export type * from "./ICreateUserOptions";
export type * from "./password-reset-tokens-table";
export type { ValidPasswordResetToken } from "./validate-password-reset-token";
export type * from "./email-verification-tokens-table";
export type { ValidEmailVerificationToken } from "./validate-email-verification-token";
