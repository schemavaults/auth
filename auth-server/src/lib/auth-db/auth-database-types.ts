import type {
  ApiServerDomainsTable,
  UsedApiServerDomainRefIdsTable,
  ApiServerScopesTable,
  AppApiScopePoliciesTable,
  AppApiScopeGrantsTable,
  UserAppScopeConsentsTable,
  ApiServersTable,
  AppsToApisPermissionsTable,
  AppsToHardcodedApisPermissionsTable,
} from "./apis";
import type {
  AppCallbackUrlsTable,
  AppClientSecretsTable,
  AppDomainsTable,
  AppServiceAccountOrganizationRolesTable,
  AppsTable,
  AuthorizedAppsTable,
} from "./apps";
import type { JwtKeysTable } from "./jwt_keys";
import type {
  OrganizationMembershipRolesTable,
  OrganizationsTable,
  OrganizationInvitationsTable,
} from "./organizations";
import type {
  OrganizationMfaGracePeriodsTable,
  OrganizationMfaRemovalsTable,
  OrganizationMfaRequirementsTable,
} from "./organization-mfa-requirements";
import type {
  AuthorizationCodesTable,
  PasswordsTable,
  PasswordResetTokensTable,
  EmailVerificationTokensTable,
  UsersTable,
  InviteCodesTable,
  InviteCodeRevocationsTable,
  DeletedUserUidsTable,
} from "./users";
import type { JwksAccessKeysForHardcodedTable, JwksAccessKeysTable } from "./jwks-access-keys";
import type { ServerSettingsTable } from "./server-settings";
import type { ServerBrandingAssetsTable } from "./branding";
import type { TokenRevocationsTable } from "./token-revocations";
import type { IssuedTokensTable } from "./issued-tokens";
import type { ServerTracesTable } from "./server-traces";
import type { ErrorsTable } from "./errors";
import type { ClientErrorsTable } from "./client-errors";
import type { UserEmailLogTable } from "./user-email-log";
import type { AuditEventsTable } from "./audit-events";
import type { LogRollupDaysTable, LogRollupsTable } from "./log-rollups/log-rollups-table";
import type { AccountDeletionRequestsTable } from "./account-deletion-requests/account-deletion-requests-table";
import type {
  AppDeviceAuthorizationPoliciesTable,
  DeviceAuthorizationsTable,
} from "./device-authorizations/device-authorizations-table";
import type {
  UserMfaFactorsTable,
  UserMfaRecoveryCodesTable,
  UserWebauthnCredentialsTable,
} from "./mfa";

export type AuthDatabase = {
  apps: AppsTable;
  app_domains: AppDomainsTable;
  app_callback_urls: AppCallbackUrlsTable;
  app_client_secrets: AppClientSecretsTable;
  app_service_account_organization_roles: AppServiceAccountOrganizationRolesTable;
  api_servers: ApiServersTable;
  api_server_domains: ApiServerDomainsTable;
  used_api_server_domain_ref_ids: UsedApiServerDomainRefIdsTable;
  api_server_scopes: ApiServerScopesTable;
  app_api_scope_policies: AppApiScopePoliciesTable;
  app_api_scope_grants: AppApiScopeGrantsTable;
  user_app_scope_consents: UserAppScopeConsentsTable;
  authorized_apps: AuthorizedAppsTable;
  apps_to_apis_permissions: AppsToApisPermissionsTable;
  apps_to_hardcoded_apis_permissions: AppsToHardcodedApisPermissionsTable;
  users: UsersTable;
  deleted_user_uids: DeletedUserUidsTable;
  passwords: PasswordsTable;
  password_reset_tokens: PasswordResetTokensTable;
  email_verification_tokens: EmailVerificationTokensTable;
  user_email_log: UserEmailLogTable;
  audit_events: AuditEventsTable;
  account_deletion_requests: AccountDeletionRequestsTable;
  authorization_codes: AuthorizationCodesTable;
  device_authorizations: DeviceAuthorizationsTable;
  app_device_authorization_policies: AppDeviceAuthorizationPoliciesTable;
  invite_codes: InviteCodesTable;
  invite_code_revocations: InviteCodeRevocationsTable;
  organizations: OrganizationsTable;
  organization_membership_roles: OrganizationMembershipRolesTable;
  organization_invitations: OrganizationInvitationsTable;
  organization_mfa_requirements: OrganizationMfaRequirementsTable;
  organization_mfa_grace_periods: OrganizationMfaGracePeriodsTable;
  organization_mfa_removals: OrganizationMfaRemovalsTable;
  jwt_keys: JwtKeysTable;
  jwks_access_keys: JwksAccessKeysTable;
  jwks_access_keys_for_hardcoded: JwksAccessKeysForHardcodedTable;
  token_revocations: TokenRevocationsTable;
  issued_tokens: IssuedTokensTable;
  server_settings: ServerSettingsTable;
  server_branding_assets: ServerBrandingAssetsTable;
  server_traces: ServerTracesTable;
  errors: ErrorsTable;
  client_errors: ClientErrorsTable;
  log_rollup_days: LogRollupDaysTable;
  log_rollups: LogRollupsTable;
  user_mfa_factors: UserMfaFactorsTable;
  user_mfa_recovery_codes: UserMfaRecoveryCodesTable;
  user_webauthn_credentials: UserWebauthnCredentialsTable;
};
