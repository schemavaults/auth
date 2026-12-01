export {
  ERROR_MESSAGE_CATALOG,
  isValidErrorId,
} from "./auth-error-message-catalog";
export type { SchemaVaultsAuthErrorId } from "./auth-error-message-catalog";

export {
  AppAlreadyConnectedToApiServerError,
  isAppAlreadyConnectedToApiServerError,
} from "./app-to-api-connection-errors";

export {
  userDataSchema,
  createUserDataSchema,
  isUserDataSubClaim,
  toUserDataSubClaim,
  uidFromUserDataSubClaim,
  type UserData,
  type CreateUserDataSchemaOptions,
  type UserDataAuthServerAppIdSource,
  USERNAME_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  MAX_USER_NAME_PART_LENGTH,
  USERNAME_REGEX,
  usernameFormatSchema,
  userNamePartSchema,
  userDisplayNameSchema,
  userProfileNamesSchema,
  updateUserProfileRequestSchema,
  userProfileResponseSchema,
  type Username,
  type UserProfileNames,
  type UpdateUserProfileRequest,
  type UserProfileResponse,
} from "./user_data";

export * from "./credentials";
export type * from "./credentials";

// Shapes of tokens
export * from "./token-data";
export type * from "./token-data";

// Auth state on the client
export type { AuthClientState } from "./frontend-client-state";

export * from "./middleware";
export type * from "./middleware";

export * from "./pkce";
export type * from "./pkce";

export * from "./oidc";
export type * from "./oidc";

export * from "./api-scopes";
export type * from "./api-scopes";
export {
  SCOPE_TOKEN_REGEX,
  isScopeToken,
  isScopeDefinition,
  scopeDefinitionProblem,
  MAX_SCOPE_VALUE_LENGTH,
  MAX_SCOPE_DESCRIPTION_LENGTH,
  scopeValue,
  scopeValues,
  defineScope,
  defineScopes,
  oidcScopes,
  parseScope,
  formatScope,
  missingFromScope,
  scopeIncludes,
} from "./scopes";
export type {
  DefinedScopes,
  GrantedScopeInput,
  ScopeDefinition,
  ScopeInput,
  ScopeRequirement,
} from "./scopes";

export { sha256_base64url } from "./sha256_digest";

export {
  authenticateResultSchema,
  authenticatedAuthenticateResultSchema,
  mfaRequiredAuthenticateResultSchema,
  authenticateFailureResultSchema,
  challengeExpiredAuthenticateResultSchema,
  emailVerificationRequiredAuthenticateResultSchema,
  availableMfaFactorSchema,
  collapseWebauthnFactors,
  type AuthenticateResult,
  type AuthenticatedAuthenticateResult,
  type MfaRequiredAuthenticateResult,
  type AuthenticateFailureResult,
  type ChallengeExpiredAuthenticateResult,
  type EmailVerificationRequiredAuthenticateResult,
  type AvailableMfaFactor,
} from "./authenticate_result";

export * from "./mfa";
export {
  createRequestTokensResultSchema,
  type RequestTokensResult,
  createSuccessfullyGeneratedTokensRecordSchema,
  type SuccessfullyGeneratedTokensRecord,
} from "./request_tokens_result";

export { getAuthServerUrl } from "@schemavaults/app-definitions";
export { appIdSchema } from "@schemavaults/app-definitions";

export {
  createAudienceSchema,
  createAudienceListSchema,
  createResourceUrlAudienceSchema,
  isResourceUrlAudience,
  RESOURCE_URL_AUDIENCE_MAX_LENGTH,
} from "./audience-schema";
export type { AudienceSchemaOverrides } from "./audience-schema";

export {
  inviteCodeFormatSchema,
  inviteCodeDefinitionSchema,
  inviteCodeRecordSchema,
  isInviteCodeRevoked,
} from "./invite-code";
export type {
  InviteCode,
  InviteCodeDefinition,
  InviteCodeRecord,
} from "./invite-code";

export {
  organizationIdSchema,
  isValidOrganizationID,
  RESERVED_ORGANIZATION_IDS,
  organizationDefinitionSchema,
  getHardcodedOrgs,
  getAuthServerOwnerOrganizationId,
  DEFAULT_AUTH_SERVER_OWNER_ORGANIZATION_ID,
  getAuthServerOwnerOrganizationName,
  DEFAULT_AUTH_SERVER_OWNER_ORGANIZATION_NAME,
  MAXIMUM_USER_ORGANIZATIONS,
  MINIMUM_ORGANIZATION_ID_LENGTH,
  MAXIMUM_ORGANIZATION_ID_LENGTH,
  inviteMemberInputModes,
  inviteMemberFormSchema,
  assignableOrganizationMembershipRoles,
  assignableOrganizationMembershipRoleSchema,
  assignMemberFormSchema,
  serviceAccountOrganizationMembershipRoles,
  serviceAccountOrganizationMembershipRoleSchema,
  isServiceAccountOrganizationMembershipRole,
  organizationInvitationStatusTypes,
  organizationInvitationStatusSchema,
  organizationInvitationSchema,
  organizationMembershipRoleTypes,
  organizationMembershipRoleTypeSchema,
  isValidOrganizationMembershipRoleType,
  organizationMembershipRoleDetailsSchema,
  isValidOrganizationMembershipRoleDetails,
} from "./organizations";
export type {
  OrganizationID,
  OrganizationDefinition,
  InviteMemberInputMode,
  InviteMemberFormValues,
  InviteMemberSubmitData,
  AssignableOrganizationMembershipRole,
  AssignMemberFormValues,
  AssignMemberSubmitData,
  ServiceAccountOrganizationMembershipRole,
  OrganizationInvitationStatus,
  OrganizationInvitation,
  UserPendingInvitation,
  OrganizationInvitationWithUserData,
  OrganizationMembershipRoleType,
  OrganizationMembershipRoleDetails,
} from "./organizations";

export { MaximumBrowserCookieSize } from "./MaximumBrowserCookieSize";

export {
  RefreshTokenCookieName,
  RefreshTokenExpiryCookieName,
} from "./RefreshTokenCookieNames";

export {
  AccessTokenCookieName,
  AccessTokenExpiryCookieName,
} from "./AccessTokenCookieNames";

export { determineRefreshTokenCookieSameSiteValue } from "./determineRefreshTokenCookieSameSiteValue";

export { authorizeClientApplicationFormType } from "./authorize-client-application-form-type";

export {
  paginationOptionsSchema,
  DEFAULT_PAGINATION_PAGE_INDEX,
  DEFAULT_PAGINATION_PAGE_SIZE,
  isValidPaginationOptions,
} from "./pagination";
export type { PaginationOptions } from "./pagination";

export { timingSafeStringEqual } from "./timing-safe-string-equal";

export {
  sanitizeNextHref,
  MAX_NEXT_HREF_LENGTH,
} from "./sanitize-next-href";

export { isOriginInAllowedList } from "./cors";

export {
  CLIENT_ERROR_REPORT_LIMITS,
  clientErrorReportSchema,
  CLIENT_ERROR_REDACTED,
  isClientErrorSecretKey,
  redactClientErrorContext,
  redactClientErrorReport,
  redactClientErrorText,
} from "./client-errors";
export type { ClientErrorReport } from "./client-errors";

export { isRedirectUriInCallbackAllowlist } from "./oauth2";

export {
  oauth2StateSchema,
  OAUTH2_STATE_VSCHAR_REGEX,
  parseOAuth2State,
  OAuth2StateValidationError,
} from "./oauth2-state-schema";
export type { OAuth2State } from "./oauth2-state-schema";
