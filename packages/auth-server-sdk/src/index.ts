export * from "./middleware";
export type * from "./middleware";

export * from "./route_guards";
export type * from "./route_guards";

export * from "./JwtKeyManager";
export type * from "./JwtKeyManager";

export * from "./DatabaseResourceGroup";
export type * from "./DatabaseResourceGroup";

export { redirectWithError } from "./redirect-with-error";
export type * from "./redirect-with-error";

export {
  ERROR_MESSAGE_CATALOG,
  isValidErrorId,
} from "./auth-server-error-message-catalog";
export type { SchemaVaultsAuthErrorId } from "./auth-server-error-message-catalog";

import MaximumBrowserCookieSize from "./MaximumBrowserCookieSize";
export { MaximumBrowserCookieSize };

// API Server IDs
export {
  getSchemavaultsApiServerId,
  getSchemavaultsApiServerId as getSchemaVaultsApiServerId
} from "./env/get-schemavaults-api-server-id";
export type { ApiServerId } from "@schemavaults/app-definitions";
export { apiServerIdSchema } from "@schemavaults/app-definitions";

// Client Application IDs
export {
  getSchemavaultsClientApplicationId,
  getSchemavaultsClientApplicationId as getSchemaVaultsClientApplicationId
} from "./env/get-schemavaults-client-application-id";
export type { AppId } from "@schemavaults/app-definitions";
export { appIdSchema } from "@schemavaults/app-definitions";

// Cookie Names
export {
  RefreshTokenCookieName,
  RefreshTokenExpiryCookieName,
} from "./RefreshTokenCookieNames";
export {
  AccessTokenCookieName,
  AccessTokenExpiryCookieName,
} from "./AccessTokenCookieNames";

export { default as getStringByteSize } from "./getStringByteSize";

export { redirectToLogin } from "./redirect-to-login";
export type * from "./redirect-with-error";

// App Environment
export { getAppEnvironment } from "./env/get-app-environment";
export type { SchemaVaultsAppEnvironment } from "./env/get-app-environment";
export { schemaVaultsAppEnvironmentSchema } from "@schemavaults/app-definitions";

// Decode helper
export { decodeJWTsWithKeyManager } from "./decode-jwts-with-key-manager";
export type {
  IDecodeJWTsWithKeyManagerOutput,
  DecodeJWTsWithKeyManagerOptions,
} from "./decode-jwts-with-key-manager";
// RFC 8693 actor of a decoded token (`IRouteGuard.actor`, decoder `actor`)
export type { TokenActor } from "@schemavaults/jwt";
export {
  resolveExpectedTokenAudience,
  normalizeAcceptedAudiences,
} from "./resolve-expected-token-audience";

// Check user organization membership from auth server (for resource servers)
export { isUserInOrganization } from "./isUserInOrganization";
export type { IIsUserInOrganizationOptions } from "./isUserInOrganization";
export {
  listUserOrganizations,
  SUBJECT_TOKEN_HEADER_NAME,
} from "./listUserOrganizations";
export type { IListUserOrganizationsOptions } from "./listUserOrganizations";

// RFC 7662 token introspection of this API server's access tokens
export {
  getActorFromIntrospectionResult,
  introspectToken,
  tokenIntrospectionResultSchema,
} from "./introspectToken";
export type {
  IIntrospectTokenOptions,
  IntrospectedTokenActor,
  TokenIntrospectionResult,
} from "./introspectToken";

// Confidential clients: delegated tokens for agents (RFC 8693 token
// exchange) and token revocation (RFC 7009)
export {
  exchangeTokenForDelegatedToken,
  delegatedTokenResponseSchema,
  revokeToken,
  OAuthEndpointError,
} from "./confidential-client";
export type {
  ConfidentialClientCredentials,
  DelegatedTokenResponse,
  IExchangeTokenForDelegatedTokenOptions,
  IRevokeTokenOptions,
} from "./confidential-client";

// Re-export user data types
export { userDataSchema } from "@schemavaults/auth-common";
export type { UserData } from "@schemavaults/auth-common";
// Scope definitions (from auth-common), for route guards' `required_scopes`,
// `exchangeTokenForDelegatedToken({ scope })` and scope manifests.
export {
  defineScope,
  defineScopes,
  oidcScopes,
  formatScope,
  parseScope,
  scopeIncludes,
} from "@schemavaults/auth-common/scopes";
export type {
  DefinedScopes,
  ScopeDefinition,
  ScopeInput,
  ScopeRequirement,
} from "@schemavaults/auth-common/scopes";

// Re-export organization types
export {
  organizationIdSchema,
  organizationDefinitionSchema,
  isValidOrganizationID,
  getAuthServerOwnerOrganizationId,
  DEFAULT_AUTH_SERVER_OWNER_ORGANIZATION_ID,
  isValidOrganizationMembershipRoleType,
  organizationMembershipRoleTypes,
  organizationMembershipRoleTypeSchema,
} from "@schemavaults/auth-common/organizations";
export type {
  OrganizationID,
  OrganizationDefinition,
  OrganizationMembershipRoleType,
} from "@schemavaults/auth-common/organizations";

// Re-export app types
export type {
  SchemaVaultsApp,
  SchemaVaultsAppDomainRef,
} from "@schemavaults/app-definitions";

// Re-export API types
export type {
  SchemaVaultsApiServerDefinition,
  SchemaVaultsApiServerDomainRef,
} from "@schemavaults/app-definitions";

// Loading hardcoded apps/apis
export { getAuthServerUrl } from "@schemavaults/app-definitions";

// Auth server URL for the current app environment
export { default as getSchemaVaultsAuthServerUrl } from "./env/get-schemavaults-auth-server-url";

export { loadJwksAccessPrivateKey } from "@/env/loadJwksAccessPrivateKey";
export type { LoadJwksAccessPrivateKeyOptions } from "@/env/loadJwksAccessPrivateKey";
