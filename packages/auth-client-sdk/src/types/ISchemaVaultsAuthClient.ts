import type {
  AccessToken,
  RefreshToken,
  UserData,
  CodeChallengeWithDetails,
  PaginationOptions,
  AuthenticateResult,
  MfaFactorType,
  MfaStatusResponse,
  MfaFactorStatusResponse,
  MfaEnrollResponse,
  MfaVerifyEnrollmentResponse,
  MfaProof,
  WebauthnEnrollOptionsResponse,
  WebauthnCredentialSummary,
  WebauthnAuthenticationOptionsResponse,
  WebauthnRegistrationResponse,
  OrganizationMembershipRoleDetails,
  SchemaVaultsAuthErrorId,
} from "@schemavaults/auth-common";
import type { Credentials } from "@/types/credentials";
import type { ReportErrorOptions } from "@/lib/telemetry/build-client-error-report";
import type { AuthenticationOutcomeType } from "@/lib/authentication-outcome-type";
import type { AcquireAccessTokenOptions } from "@/types/acquire-access-token-options";
import type { AuthenticateWithRedirectOptions } from "@/types/authenticate-with-redirect-options";
import type {
  ApiServerId,
  AppId,
  ListApiServersQueryResponse,
  ListApiServersQueryType,
  ListAppsQueryResponse,
  ListAppsQueryType,
  SchemaVaultsApiServerDefinition,
  SchemaVaultsApiServerDomainRef,
  SchemaVaultsApp,
  SchemaVaultsAppCreationRequest,
  SchemaVaultsApiServerCreationRequest,
  SchemaVaultsAppCallbackUrlRef,
  SchemaVaultsAppDomainRef,
} from "@schemavaults/app-definitions";
import type {
  ClientApplicationSecretMetadata,
  GeneratedClientApplicationSecret,
} from "@/lib/client-application-secret";
import type {
  ClientApplicationServiceAccountStatus,
  CreatedClientApplicationServiceAccount,
  UpdatedClientApplicationServiceAccountOrganizationMembership,
} from "@/lib/client-application-service-account";
import type { AuthorizeClientApplicationConsent } from "@/lib/send-authorize-client-application-request";
import type { ClientApplicationDeviceAuthorizationPolicy } from "@/lib/client-application-device-authorization";
import type { SignInWithDeviceAuthorizationOptions } from "@/lib/device-authorization/sign-in-with-device-authorization";
import type {
  RevokeClientApplicationAuthorizationResult,
  RevokeMyAppScopeConsentResult,
} from "@/lib/connected-apps";
import type {
  AppConsentStatus,
  ConnectedApp,
  ApiScopeManifestInput,
  ApiServerScope,
  ApiServerScopeSyncResult,
  AppApiScopePolicy,
  ServiceAccountOrganizationMembershipRole,
  CreateApiServerScopeRequest,
  UpdateApiServerScopeRequest,
  UpdateAppApiScopePolicyRequest,
  ScopeInput,
} from "@schemavaults/auth-common";
import type { ApiServerDynamicClientPolicyUpdate } from "@/lib/update-api-server-dynamic-client-policy";
import type { ApiServerDomainVerificationAttempt } from "@/lib/api-server-domain-verification";
import type { CreatedApiServer } from "@/lib/create-api-server";
import type { ConnectAppToApiServerOptions } from "@/lib/connect-app-to-api-server";
import type {
  ApiServerDomainVerification,
  ApiServerDomainVerificationMethod,
} from "@schemavaults/app-definitions";
import type { OrganizationMembershipVisibility } from "@schemavaults/app-definitions";
import type {
  DynamicClientRegistrationRequest,
  DynamicClientRegistrationResponse,
} from "@schemavaults/auth-common";

export interface ISchemaVaultsAuthClient {
  version: string;
  app_id: AppId;
  auth_server_url: string;

  // Whether errors are reported to the auth server (false when constructed
  // with `disable_telemetry: true`)
  telemetryEnabled: boolean;
  // Report an error to the auth server's client error intake. Fire and
  // forget; does nothing when telemetry is disabled.
  reportError: (error: unknown, opts?: ReportErrorOptions) => void;

  // Authenticate the user. `scope` (space-delimited, RFC 6749 §3.3)
  // defaults to DEFAULT_AUTH_SCOPE ("openid email profile").
  login: (opts?: AuthenticateWithRedirectOptions) => Promise<void>;

  /**
   * @name signInWithDeviceAuthorization
   * @description Sign the user in on a device that cannot show the login
   * page (a CLI, a TV app) with the OAuth 2.0 device authorization grant
   * (RFC 8628): requests a code, hands it to `onUserCode` to show the user
   * with the auth server's `/device` page, waits until the user approves it
   * there, then stores the session as a browser sign-in does. The scope
   * (default: the client's sign-in scope) must include `openid`. The app's
   * managers must have enabled the grant on the auth server.
   * @throws TokenEndpointRequestFailedError when the auth server refuses the
   * request, or the user denies it (`oauth_error: "access_denied"`) or lets
   * it expire (`"expired_token"`).
   */
  signInWithDeviceAuthorization: (
    options: SignInWithDeviceAuthorizationOptions,
  ) => Promise<void>;
  register: (opts?: AuthenticateWithRedirectOptions) => Promise<void>;

  successful_logout_redirect_uri: string | undefined;

  // Log the user out, clear all tokens
  logout: () => Promise<void>;

  // Generate a code_verifier, store it locally, and return a code_challenge from its SHA256 hash
  // Used in authenticate-with-redirect login /register flows
  generateCodeChallenge: () => Promise<CodeChallengeWithDetails>;

  // Persist a PKCE code verifier so it can be loaded again across a full
  // page navigation (e.g. the login → /auth/mfa redirect, where the
  // verifier was created in the login form's JS context and would
  // otherwise be lost). Keyed by `challenge_time`, matching the loader.
  storeCodeVerifier: (code_verifier: string, challenge_time: number) => void;

  // Load a previously-stored PKCE code verifier by `challenge_time`.
  // Returns `null` if no verifier was stored. Used when completing a
  // login that started in a different page-load context (e.g. the MFA
  // challenge page redeeming an authorization code on the auth server's
  // own /account flow).
  loadCodeVerifier: (challenge_time: number) => string | null;

  // Send credentials to start authentication. Returns the parsed
  // AuthenticateResult discriminated union; callers must branch on `kind`
  // to handle the `mfa_required` case (see verifyMfaChallenge) and the
  // `email_verification_required` case (a third-party flow parked until
  // the account's e-mail address is verified: the auth server session is
  // set but no authorization code is issued).
  //
  // `redirect_uri` is bound to the issued authorization code and
  // verified at the token-exchange step. Pass the same value the SDK
  // sent to `/auth/login?redirect_uri=…`. Use `null` only for the auth
  // server's own /account flow (no third-party callback).
  //
  // `nonce` (OPTIONAL, OIDC Core §3.1.2.1 — pass `null` when the flow
  // carried none) is the login replay nonce bound to the minted code and
  // echoed back in the token-exchange response; `scope` (space-delimited,
  // or a list of scope values / definitions)
  // defaults to DEFAULT_AUTH_SCOPE when omitted, and `null` sends no
  // scope at all — a plain OAuth 2.1 grant (RFC 6749 §3.3: no id_token,
  // no identity claims) for third-party flows that requested none.
  sendAuthenticateRequest: (
    authentication_type: AuthenticationOutcomeType,
    client_app_id: AppId,
    credentials: Credentials,
    code_challenge: CodeChallengeWithDetails,
    redirect_uri: string | null,
    nonce: string | null,
    scope?: ScopeInput | null,
    resource?: string | null,
  ) => Promise<AuthenticateResult>;

  /**
   * Submit a TOTP code or recovery code for an in-flight MFA challenge
   * received from sendAuthenticateRequest. Resolves with the resulting
   * AuthenticateResult — `authenticated` on success, `failure` if the
   * challenge has been exhausted, `email_verification_required` when a
   * third-party flow is parked until the e-mail address is verified;
   * `mfa_required` is never returned here (the server only returns it
   * from the password endpoint).
   */
  verifyMfaChallenge: (
    challenge_id: string,
    client_app_id: AppId,
    proof: MfaProof,
  ) => Promise<AuthenticateResult>;

  /** Get the current user's MFA enrollment status. */
  getMfaStatus: () => Promise<MfaStatusResponse>;

  /**
   * Get the current user's MFA enrollment status for a single factor
   * type. Returns `{ enabled: false }` when the user has no verified
   * factor of that type.
   */
  getMfaStatusForFactorType: (
    factor_type: MfaFactorType,
  ) => Promise<MfaFactorStatusResponse>;

  /**
   * Begin TOTP enrollment for the current user. Returns the new factor's
   * id along with otpauth_url + qr_code_data_url for display.
   */
  enrollTotp: () => Promise<MfaEnrollResponse>;

  /**
   * Confirm a pending TOTP enrollment by submitting a current code. On
   * success the factor is marked verified and recovery codes are returned
   * (one-time display).
   */
  confirmTotpEnrollment: (
    factor_id: string,
    code: string,
  ) => Promise<MfaVerifyEnrollmentResponse>;

  /**
   * Remove an MFA factor by id. Requires the user's current TOTP code as
   * proof of possession.
   */
  removeFactor: (factor_id: string, code: string) => Promise<void>;

  /**
   * Regenerate the user's recovery codes. Invalidates all previous codes.
   * Requires a current TOTP code from the named verified factor as proof.
   */
  regenerateRecoveryCodes: (
    factor_id: string,
    code: string,
  ) => Promise<MfaVerifyEnrollmentResponse>;

  /**
   * Begin passkey (WebAuthn) enrollment. Returns the pending factor_id and
   * the browser registration options to run the registration ceremony with.
   */
  beginWebauthnEnrollment: () => Promise<WebauthnEnrollOptionsResponse>;

  /**
   * Confirm a pending passkey enrollment with the browser's registration
   * attestation. Recovery codes are returned only if this is the user's
   * first verified factor (see `recovery_codes_issued`).
   */
  confirmWebauthnEnrollment: (
    factor_id: string,
    attestation: WebauthnRegistrationResponse,
    label?: string,
  ) => Promise<MfaVerifyEnrollmentResponse>;

  /** List the current user's enrolled passkeys. */
  listWebauthnCredentials: () => Promise<WebauthnCredentialSummary[]>;

  /**
   * Remove a passkey by id. Requires step-up proof: a TOTP code, a fresh
   * passkey assertion (from getWebauthnStepUpOptions), or a recovery code.
   */
  removeWebauthnFactor: (factor_id: string, proof: MfaProof) => Promise<void>;

  /**
   * Request a WebAuthn assertion challenge to authorize a sensitive action
   * (removing a passkey) inside an authenticated session.
   */
  getWebauthnStepUpOptions: () => Promise<WebauthnAuthenticationOptionsResponse>;

  /**
   * Login-time request for a WebAuthn assertion challenge bound to an
   * in-flight MFA challenge. Submit the assertion via verifyMfaChallenge.
   */
  getWebauthnAuthenticationOptions: (
    challenge_id: string,
    client_app_id: AppId,
  ) => Promise<WebauthnAuthenticationOptionsResponse>;

  // Where to send the user after they are successfully logged in and have acquired access/refresh tokens
  successful_authentication_redirect_uri: string;

  // Where to send the user in order to trade an authorization code + code verifier for a refresh token
  authorize_uri: string | undefined;

  // Where to send the user when an unrecoverable error occurs in an
  // SDK-driven flow (defaults to "/auth/error" if not configured at
  // client construction). Hosting apps can override via
  // `IAuthClientConstructorOptions.error_page_uri`.
  error_page_uri: string;

  /**
   * @name buildErrorPageUrl
   * @description Build a URL to the hosting app's error page, encoding the
   *   given HTTP-style error code and SchemaVaults auth `error_id`. The
   *   `error_id` is validated against the auth-common error catalog so
   *   callers can only construct links the error page knows how to render.
   * @argument error_id A SchemaVaults auth error identifier from the
   *   auth-common error catalog
   * @argument error_code Optional HTTP-style error code (4xx-5xx); defaults to 500
   * @throws if `error_id` is not in the catalog or `error_code` is out of range
   */
  buildErrorPageUrl: (
    error_id: SchemaVaultsAuthErrorId,
    error_code?: number,
  ) => string;

  // Takes an authorization code, attempts to retrieve the code_verifier from storage using the challenge_time, and exchanges the authorization code + verifier for auth tokens.
  // The `received_state` argument is the OAuth2 `state` parameter as
  // observed on the callback URL. The SDK compares it to the value it
  // persisted before the authorize redirect and rejects any mismatch as
  // a CSRF / session-fixation attempt (RFC 6749 §10.12).
  // `expected_nonce` is the login replay nonce for same-context flows
  // (the auth server's own /account login); redirect flows load their
  // stored nonce internally. The id_token's `nonce` claim must match or
  // the exchange is rejected as a possible replay.
  // `received_iss` is the RFC 9207 `iss` parameter as observed on the
  // callback URL (redirect flows). When supplied it is verified against
  // the configured auth server URL, defending against authorization
  // server mix-up attacks; forward it from the callback whenever
  // available.
  handleSuccessfulAuthentication: (
    authorization_code: string,
    challenge_time: number,
    code_verifier?: string,
    received_state?: string | null,
    expected_nonce?: string | null,
    received_iss?: string | null,
  ) => Promise<void>;

  /**
   * @name consumeNextHref
   * @description Read (and forget) the `next_href` that `login()` /
   * `register()` stored for the flow started at `challenge_time` (the
   * callback's `challenge_time` search param): the same-origin page to send
   * the user to instead of `successful_authentication_redirect_uri`.
   * @returns The validated path, or null when the flow stored none (or it
   * expired with the flow, or the adapter cannot store it).
   */
  consumeNextHref: (challenge_time: number) => string | null;

  /**
   * @name needsReauthorization
   * @description Whether the signed-in session's sign-in asked for less
   * than the client's `authorization_params` name (e.g. it predates them),
   * so the session needs a new authorization request (`login()`) to be
   * granted them. False without `authorization_params` or a session.
   */
  needsReauthorization: () => boolean;

  getAccessTokenFromCache: (token_id: string) => AccessToken | null;
  getRefreshTokenFromCache: () => RefreshToken | null;
  hasHttpOnlyRefreshToken: () => boolean;

  /**
   *
   * @param opts Options for the type & how the access token should be retrieved
   * @param ensure_fresh Make sure this access token is acquired from the auth server "fresh"; don't use one from the cache (if it exists)
   * @returns AccessToken
   */
  acquireAccessToken: (opts: AcquireAccessTokenOptions) => Promise<AccessToken>;

  // Whether the client should only use HTTPS
  secure: boolean;

  // Current user data
  currentUser: UserData | null;

  /**
   * @name onAuthStateChanged
   * @param listener A callback that is called whenever an auth state change event is emitted
   * @param listener_id A unique ID for this listener, to allow it to be removed. A uuid is generated if an ID is not supplied.
   * @returns The listener_id that the callback was registered with
   */
  onAuthStateChanged: (listener: () => void, listener_id?: string) => string;

  /**
   * @name removeAuthStateChangeListener
   * @param listener_id A unique ID for the listener callback to remove
   * @returns None
   * @throws if no callback with listener_id exists, or if it was unable to be deleted
   */
  removeAuthStateChangeListener: (listener_id: string) => void;

  /**
   * @name loadSavedAuthorizationCodeVerifiers
   * @returns Code verifiers saved by auth adapter
   */
  loadSavedAuthorizationCodeVerifiers: () => Promise<Record<number, string>>;

  /**
   * @name isAuthenticated
   * @returns Getter that returns true if there is a user currently signed in, false otherwise
   * @description This works off the client's assumption that it is/isn't authenticated. Great for a quick 'am i logged in?' check.
   * @see checkIfAuthenticatedWithServer
   */
  isAuthenticated: boolean;

  /**
   * @name checkIfAuthenticatedWithServer
   * @returns A promise resolving with the current user's data (if authenticated), or null if not logged in
   * @description Sends a request to the auth server to check if the client is currently authenticated.
   *   The returned user data is also synced into the local cache (with an auth
   *   state change event when it differs), so stale claims self-heal over time.
   * @see isAuthenticated
   */
  checkIfAuthenticatedWithServer: () => Promise<UserData | null>;

  /**
   * @name refreshUserData
   * @returns A promise resolving with the freshly-loaded current user's data,
   *   or null if no user is logged in
   * @description Forces a refresh-token exchange (rotating the refresh token
   *   and re-minting default-audience access tokens) so that token claims and
   *   the cached `currentUser` reflect the current server-side user record.
   *   Fires the auth state change event when the cached user data changed.
   *   Use after an action known to change the user's claims (e.g. completing
   *   email verification) to reflect it immediately without a re-login.
   */
  refreshUserData: () => Promise<UserData | null>;

  /**
   * @name sendAuthorizeClientApplicationRequest
   * @description Sends a request to the auth server to authorize a client application request auth tokens on your behalf (still need to be logged in)
   * @param app_id The ID of the app to authorize
   * @param state Optional OAuth2 `state` CSRF nonce for the in-flight authorize request. Not persisted server-side — only passed for API hygiene.
   * @returns A promise that resolves or rejects based on if the request succeeds
   */
  sendAuthorizeClientApplicationRequest: (
    app_id: AppId,
    state?: string | null,
    /**
     * Per-scope consent: the request's `scope` / `resource` and the API
     * scopes the user approved on the consent screen.
     */
    consent?: AuthorizeClientApplicationConsent,
  ) => Promise<void>;

  /**
   * @name getAppConsentStatus
   * @description Whether the signed-in user authorized an app, and what the
   * consent screen has to ask for before an authorization code for this
   * authorization request (`scope`, RFC 8707 `resource`) is handed to it.
   */
  getAppConsentStatus: (
    app_id: AppId,
    request?: { scope?: string | null; resource?: string | null },
  ) => Promise<AppConsentStatus>;

  /**
   * @name checkAppAuthorization
   * @description Checks whether the current user has already authorized a given app
   * @returns A promise resolving to true if the app is authorized, false otherwise
   */
  checkAppAuthorization: (app_id: AppId) => Promise<boolean>;

  /**
   * @name loadClientApplicationDefinition
   * @description Load a client application definition
   * @returns A promise resolving to a SchemaVaultsApp object, if found and accessible
   */
  loadClientApplicationDefinition: (app_id: AppId) => Promise<SchemaVaultsApp>;

  /**
   * @name listClientApplications
   * @description List client applications in the auth-server database
   * @argument query_type ListAppsQueryType
   * @argument query_params URLSearchParams Additional search paramaters for the query. E.g. ?organization_id=x
   * @argument pagination PaginationOptions
   * @returns A promise resolving to a list of ListAppsQueryResponse objects, if query was met
   */
  listClientApplications: (
    query_type: ListAppsQueryType,
    query_params?: URLSearchParams,
    pagination?: PaginationOptions,
  ) => Promise<ListAppsQueryResponse>;

  /**
   * @name createClientApplication
   * @description Creates a client application reference in the auth-server
   * database, together with the optional `initial_domains` and
   * `initial_callback_urls` (written in the same transaction: if any is
   * refused, nothing is created). Without a callback URL in an environment,
   * a public client cannot sign users in there, and a confidential client
   * accepts any path on its domains as a redirect_uri.
   * @argument App definition (plus optional initial domains / callback URLs) to write to database
   * @returns A promise resolving if creation succeeds
   */
  createClientApplication: (
    app_definition: SchemaVaultsAppCreationRequest,
  ) => Promise<void>;

  /**
   * @name createClientApplicationDomain
   * @description Creates a domain for a client application in the auth-server database
   * @argument App domain definition to write to database
   * @returns A promise resolving if creation succeeds
   */
  createClientApplicationDomain: (
    app_domain_definition: SchemaVaultsAppDomainRef,
  ) => Promise<void>;

  /**
   * @name deleteClientApplicationDomain
   * @description Detach a domain from a client application. Its origin is
   * no longer allowed for CORS or (without explicit callback URLs) as a
   * redirect_uri origin
   * @argument app_id The unique ID of the client application
   * @argument app_domain_ref_id The unique ID of the domain entry
   * @returns A promise resolving if deletion succeeds
   */
  deleteClientApplicationDomain: (
    app_id: AppId,
    app_domain_ref_id: string,
  ) => Promise<void>;

  /**
   * @name loadApiServerDefinition
   * @description Load an API server definition
   * @argument api_server_id The unique ID of the API server definition to load
   * @returns A promise resolving to a SchemaVaultsApp object, if found and accessible
   */
  loadApiServerDefinition: (
    api_server_id: ApiServerId,
  ) => Promise<SchemaVaultsApiServerDefinition>;

  /**
   * @name updateApiServerDynamicClientPolicy
   * @description Update whether clients registered through RFC 7591 dynamic
   * client registration may request tokens for an API server without an
   * explicit connection (`allow_dynamic_clients`), and how an RFC 8707
   * `resource` URL is matched against the server's registered domains
   * (`resource_url_match_mode`). Requires management access to the API server.
   * @returns The updated API server definition
   */
  updateApiServerDynamicClientPolicy: (
    api_server_id: ApiServerId,
    update: ApiServerDynamicClientPolicyUpdate,
  ) => Promise<SchemaVaultsApiServerDefinition>;

  /**
   * @name listApiServerScopes
   * @description List the API scopes an API server defines (OAuth 2.0 scope
   * values such as `notes:read`, requested with the API server as the RFC
   * 8707 `resource` of an authorization request).
   */
  listApiServerScopes: (api_server_id: ApiServerId) => Promise<ApiServerScope[]>;

  /**
   * @name createApiServerScope
   * @description Define a new API scope on an API server. Requires
   * management access to the API server.
   */
  createApiServerScope: (
    api_server_id: ApiServerId,
    scope: CreateApiServerScopeRequest,
  ) => Promise<ApiServerScope>;

  /**
   * @name updateApiServerScope
   * @description Change an API scope's description (its value is
   * immutable). Requires management access to the API server.
   */
  updateApiServerScope: (
    api_server_id: ApiServerId,
    api_server_scope_id: string,
    update: UpdateApiServerScopeRequest,
  ) => Promise<ApiServerScope>;

  /**
   * @name deleteApiServerScope
   * @description Delete an API scope. Requires management access to the
   * API server.
   */
  deleteApiServerScope: (
    api_server_id: ApiServerId,
    api_server_scope_id: string,
  ) => Promise<void>;

  /**
   * @name syncApiServerScopes
   * @description Import a scope manifest (the contents of an
   * `api-scopes.json` file) into an API server: creates the scopes it adds
   * and updates the changed ones, never deleting any (`not_in_manifest`
   * lists those it leaves out). `dry_run` previews the import without
   * writing. Its `$schema` may name any auth server deployment's manifest
   * JSON Schema. Requires management access to the API server; imports
   * (not previews) are restricted to the auth server's own app.
   */
  syncApiServerScopes: (
    api_server_id: ApiServerId,
    manifest: ApiScopeManifestInput,
    options?: { dry_run?: boolean },
  ) => Promise<ApiServerScopeSyncResult>;

  /**
   * @name getAppApiScopePolicy
   * @description Which of an API server's scopes a connected app may be
   * granted: on behalf of users (all unless restricted) and for its own
   * service account on the client_credentials grant (none unless listed).
   */
  getAppApiScopePolicy: (
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ) => Promise<AppApiScopePolicy>;

  /**
   * @name updateAppApiScopePolicy
   * @description Replace a connected app's API scope allowances. Requires
   * management access to the API server.
   */
  updateAppApiScopePolicy: (
    api_server_id: ApiServerId,
    client_app_id: AppId,
    update: UpdateAppApiScopePolicyRequest,
  ) => Promise<AppApiScopePolicy>;

  /**
   * @name getAppApiConnectionFirstParty
   * @description Whether an app-to-API connection is first-party: users
   * signing in to the app for the API server (its RFC 8707 `resource`)
   * consent implicitly, so the consent screen is not shown. Requires
   * management access to the API server or the app.
   */
  getAppApiConnectionFirstParty: (
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ) => Promise<boolean>;

  /**
   * @name setAppApiConnectionFirstParty
   * @description Mark an app-to-API connection first-party, or not.
   * Platform administrators only. Resolves with the new value.
   */
  setAppApiConnectionFirstParty: (
    api_server_id: ApiServerId,
    client_app_id: AppId,
    first_party: boolean,
  ) => Promise<boolean>;

  /**
   * @name setApiServerOrganizationMembershipVisibility
   * @description Set which organizations' memberships an API server may look
   * up on the auth server's resource-server endpoints: `owning_organization`
   * (the default) or `all_organizations` (multi-tenant platform services;
   * lookups outside the owning organization must carry the user's access
   * token for the API server). Platform administrators only.
   * @returns The updated API server definition
   */
  setApiServerOrganizationMembershipVisibility: (
    api_server_id: ApiServerId,
    organization_membership_visibility: OrganizationMembershipVisibility,
  ) => Promise<SchemaVaultsApiServerDefinition>;

  /**
   * @name setApiServerDelegatedTokenPolicy
   * @description Set whether an API server accepts delegated access tokens,
   * whose RFC 8693 actor (`act`) claim names someone acting on behalf of the
   * user (e.g. a client app's agent). Turn it on only once the API server's
   * resource server runs `@schemavaults/auth-server-sdk` 0.39.0+ (older
   * versions reject tokens carrying `act`). The API server's managers
   * (organization owners/admins, the owning user) or global admins only.
   * @returns The updated API server definition
   */
  setApiServerDelegatedTokenPolicy: (
    api_server_id: ApiServerId,
    accept_delegated_tokens: boolean,
  ) => Promise<SchemaVaultsApiServerDefinition>;

  /**
   * @name getClientApplicationDeviceAuthorization
   * @description Whether a client application may use the OAuth 2.0 device
   * authorization grant (RFC 8628). Off until its managers enable it.
   * @argument app_id The unique ID of the client application
   */
  getClientApplicationDeviceAuthorization: (
    app_id: AppId,
  ) => Promise<ClientApplicationDeviceAuthorizationPolicy>;

  /**
   * @name setClientApplicationDeviceAuthorization
   * @description Enable or disable the device authorization grant for a
   * client application. Disabling discards its device sign-in requests that
   * were not redeemed yet. Dynamically registered clients can never enable it.
   * @argument app_id The unique ID of the client application
   * @argument enabled Whether the app may use the grant
   */
  setClientApplicationDeviceAuthorization: (
    app_id: AppId,
    enabled: boolean,
  ) => Promise<ClientApplicationDeviceAuthorizationPolicy>;

  /**
   * @name registerDynamicClient
   * @description Register a new OAuth 2.0 client anonymously through RFC
   * 7591 dynamic client registration (`POST /api/oidc/register`), when the
   * auth server has enabled it. Returns the issued `client_id` (and one-time
   * `client_secret` for confidential clients) with the registered metadata.
   * @throws DynamicClientRegistrationFailedError when the server refuses the
   * registration or has registration disabled.
   */
  registerDynamicClient: (
    metadata: DynamicClientRegistrationRequest,
  ) => Promise<DynamicClientRegistrationResponse>;

  /**
   * @name listApiServers
   * @description List API server definitions from the
   * @argument query_type ListApiServersQueryType
   * @argument query_params URLSearchParams Additional search paramaters for the query. E.g. ?organization_id=x
   * @argument pagination PaginationOptions
   * @returns A promise resolving to a ListApiServersQueryResponse object, if found and accessible
   */
  listApiServers: (
    query_type: ListApiServersQueryType,
    query_params?: URLSearchParams,
    pagination?: PaginationOptions,
  ) => Promise<ListApiServersQueryResponse>;

  /**
   * @name createApiServer
   * @description Create an API server reference in the auth-server database,
   * together with the optional `initial_domains` (http(s) base URLs, written
   * in the same transaction: if any is refused, nothing is created). Domain
   * verification is required after creation: every domain starts
   * unverified, so publish the DNS TXT record each one's
   * `domain_verifications` entry names, then call `verifyApiServerDomain()`.
   * @argument API server definition (plus optional initial domains) to write to database
   * @returns A promise resolving to the registered domains and their
   * (pending) verification state if creation succeeds
   */
  createApiServer: (
    api_server_definition: SchemaVaultsApiServerCreationRequest,
  ) => Promise<CreatedApiServer>;

  /**
   * @name createApiServerDomain
   * @description Create a domain for an API server reference in the auth-server database
   * @argument API server domain definition to write to database
   * @returns A promise resolving if creation succeeds
   */
  createApiServerDomain: (
    api_server_domain_definition: SchemaVaultsApiServerDomainRef,
  ) => Promise<void>;

  /**
   * @name deleteApiServerDomain
   * @description Detach a domain from an API server. RFC 8707 resource URLs
   * on it no longer resolve to the API server
   * @argument api_server_id The unique ID of the API server
   * @argument api_server_domain_ref_id The unique ID of the domain entry
   * @returns A promise resolving if deletion succeeds
   */
  deleteApiServerDomain: (
    api_server_id: ApiServerId,
    api_server_domain_ref_id: string,
  ) => Promise<void>;

  /**
   * @name listClientApplicationDomains
   * @description List domains for a client application
   * @argument app_id The unique ID of the client application to list domains for
   * @returns A promise resolving to an array of SchemaVaultsAppDomainRef objects
   */
  listClientApplicationDomains: (
    app_id: AppId,
  ) => Promise<SchemaVaultsAppDomainRef[]>;

  /**
   * @name listClientApplicationCallbackUrls
   * @description List the explicit OAuth2/OIDC callback URLs registered for a
   * client application. When any exist for an environment, redirect_uri
   * validation in that environment requires an exact match against them;
   * without any, a public client accepts no redirect_uri there (a
   * confidential client accepts any path on its registered domains).
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving to an array of SchemaVaultsAppCallbackUrlRef objects
   */
  listClientApplicationCallbackUrls: (
    app_id: AppId,
  ) => Promise<SchemaVaultsAppCallbackUrlRef[]>;

  /**
   * @name createClientApplicationCallbackUrl
   * @description Register an explicit OAuth2/OIDC callback URL for a client
   * application in the auth-server database
   * @argument app_callback_url_definition Callback URL definition to write to database
   * @returns A promise resolving if creation succeeds
   */
  createClientApplicationCallbackUrl: (
    app_callback_url_definition: SchemaVaultsAppCallbackUrlRef,
  ) => Promise<void>;

  /**
   * @name deleteClientApplicationCallbackUrl
   * @description Remove an explicit OAuth2/OIDC callback URL from a client
   * application's allowlist
   * @argument app_id The unique ID of the client application
   * @argument app_callback_url_ref_id The unique ID of the callback URL entry
   * @returns A promise resolving if deletion succeeds
   */
  deleteClientApplicationCallbackUrl: (
    app_id: AppId,
    app_callback_url_ref_id: string,
  ) => Promise<void>;

  /**
   * @name getClientApplicationSecretMetadata
   * @description Load metadata about a client application's OAuth2/OIDC client
   * secret (whether one exists and when it was generated/rotated). The secret
   * itself is never retrievable.
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving to the client secret metadata
   */
  getClientApplicationSecretMetadata: (
    app_id: AppId,
  ) => Promise<ClientApplicationSecretMetadata>;

  /**
   * @name generateClientApplicationSecret
   * @description Generate a client secret for an app that has none, making it
   * a confidential OAuth2/OIDC client. The plaintext secret is returned once
   * and never retrievable again.
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving to the generated secret
   */
  generateClientApplicationSecret: (
    app_id: AppId,
  ) => Promise<GeneratedClientApplicationSecret>;

  /**
   * @name rotateClientApplicationSecret
   * @description Rotate (or create) a client application's client secret on
   * demand. The previous secret is invalidated immediately.
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving to the new secret
   */
  rotateClientApplicationSecret: (
    app_id: AppId,
  ) => Promise<GeneratedClientApplicationSecret>;

  /**
   * @name deleteClientApplicationSecret
   * @description Remove a client application's client secret, reverting it to
   * a public OAuth2/OIDC client
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving if deletion succeeds
   */
  deleteClientApplicationSecret: (app_id: AppId) => Promise<void>;

  /**
   * @name getClientApplicationServiceAccount
   * @description Load a client application's service account — the machine
   * identity that access tokens obtained via the OAuth2 client_credentials
   * grant are issued to — together with whether the app currently holds a
   * client secret (and may therefore use that grant).
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving to the service account status
   */
  getClientApplicationServiceAccount: (
    app_id: AppId,
  ) => Promise<ClientApplicationServiceAccountStatus>;

  /**
   * @name createClientApplicationServiceAccount
   * @description Create a client application's service account ahead of
   * its first client_credentials grant (idempotent: an existing service
   * account is returned with `created: false`).
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving to the (possibly pre-existing) service account
   */
  createClientApplicationServiceAccount: (
    app_id: AppId,
  ) => Promise<CreatedClientApplicationServiceAccount>;

  /**
   * @name deleteClientApplicationServiceAccount
   * @description Remove a client application's service account. The next
   * client_credentials grant creates a new one with a different uid.
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving if deletion succeeds
   */
  deleteClientApplicationServiceAccount: (app_id: AppId) => Promise<void>;

  /**
   * @name setClientApplicationServiceAccountOrganizationMembership
   * @description Make the service account of an organization-owned client
   * application a member of the organization that owns the app, so
   * resource servers' organization membership checks accept its
   * client_credentials tokens. Service accounts cannot accept invitations;
   * this is how they join an organization. Refused for apps that are not
   * owned by an organization.
   * @argument app_id The unique ID of the client application
   * @argument role The service account's role in the organization: `member`,
   * the only role a service account can hold (organization roles such as
   * `owner` are for people; grant it API scopes for more access)
   * @returns A promise resolving to the updated membership
   */
  setClientApplicationServiceAccountOrganizationMembership: (
    app_id: AppId,
    role?: ServiceAccountOrganizationMembershipRole,
  ) => Promise<UpdatedClientApplicationServiceAccountOrganizationMembership>;

  /**
   * @name deleteClientApplicationServiceAccountOrganizationMembership
   * @description Take a client application's service account out of the
   * organization that owns the app.
   * @argument app_id The unique ID of the client application
   * @returns A promise resolving to the updated membership
   */
  deleteClientApplicationServiceAccountOrganizationMembership: (
    app_id: AppId,
  ) => Promise<UpdatedClientApplicationServiceAccountOrganizationMembership>;

  /**
   * @name listApiServerDomains
   * @description List domains for an API server
   * @argument api_server_id The unique ID of the API server to list domains for
   * @returns A promise resolving to an array of SchemaVaultsApiServerDomainRef objects
   */
  listApiServerDomains: (
    api_server_id: ApiServerId,
  ) => Promise<SchemaVaultsApiServerDomainRef[]>;

  /**
   * @name listApiServerDomainVerifications
   * @description The ownership verification state of each domain registered
   * for an API server (matched to `listApiServerDomains()` by
   * `api_server_domain_ref_id`), including the DNS TXT record that verifies
   * a pending one. Verified domains take precedence in RFC 8707
   * resource-URL resolution, and are the only ones that resolve once the
   * auth server requires verification.
   * @argument api_server_id The unique ID of the API server
   */
  listApiServerDomainVerifications: (
    api_server_id: ApiServerId,
  ) => Promise<ApiServerDomainVerification[]>;

  /**
   * @name verifyApiServerDomain
   * @description Ask the auth server to verify a domain registered for an
   * API server: with `dns_txt` (default) it looks up the domain's TXT record
   * (publish it first, and keep it published); `administrator` attests the
   * domain without DNS (platform administrators only). An unverified outcome
   * resolves with `verified: false` and the reason in `error`.
   * @argument api_server_id The unique ID of the API server
   * @argument api_server_domain_ref_id The unique ID of the domain entry
   */
  verifyApiServerDomain: (
    api_server_id: ApiServerId,
    api_server_domain_ref_id: string,
    method?: ApiServerDomainVerificationMethod,
  ) => Promise<ApiServerDomainVerificationAttempt>;

  /**
   * @name deleteClientApplication
   * @description Delete a client application from the auth-server database
   * @argument app_id The unique ID of the client application to delete
   * @returns A promise resolving if deletion succeeds
   */
  deleteClientApplication: (app_id: AppId) => Promise<void>;

  /**
   * @name deleteApiServer
   * @description Delete an API server from the auth-server database
   * @argument api_server_id The unique ID of the API server to delete
   * @returns A promise resolving if deletion succeeds
   */
  deleteApiServer: (api_server_id: ApiServerId) => Promise<void>;

  /**
   * @name connectAppToApiServer
   * @description Connect a frontend client application to an API server, allowing it to request access tokens for that API
   * @argument api_server_id The unique ID of the API server
   * @argument client_app_id The unique ID of the client application
   * @argument options `first_party: true` also marks the new connection first-party (users consent implicitly; platform administrators only, not for hardcoded API servers)
   * @returns A promise resolving if the connection succeeds
   */
  connectAppToApiServer: (
    api_server_id: ApiServerId,
    client_app_id: AppId,
    options?: ConnectAppToApiServerOptions,
  ) => Promise<void>;

  /**
   * @name disconnectAppFromApiServer
   * @description Revoke a previously-granted app-to-API connection, blocking the client application from requesting access tokens for that API server
   * @argument api_server_id The unique ID of the API server
   * @argument client_app_id The unique ID of the client application
   * @returns A promise resolving if the disconnection succeeds
   */
  disconnectAppFromApiServer: (
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ) => Promise<void>;

  /**
   * @name checkAppToApiPermission
   * @description Check if a frontend client application has permission to access an API server
   * @argument api_server_id The unique ID of the API server
   * @argument client_app_id The unique ID of the client application
   * @returns A promise resolving to true if the permission exists, false otherwise
   */
  checkAppToApiPermission: (
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ) => Promise<boolean>;

  /**
   * @name listMyOrganizationMemberships
   * @description Fetch the current user's organization memberships from
   *   `GET /api/me/organizations`. Each entry carries the organization id,
   *   display name, the user's role in that org, and the membership's
   *   creation timestamp. Only available on the auth server's own frontend:
   *   the endpoint takes the auth server session, and other client apps can
   *   never obtain access tokens for the auth server, so on any other app
   *   this rejects with {@link MyOrganizationMembershipsUnavailableError}.
   *   A resource server lists its users' memberships server-side instead
   *   (`listUserOrganizations()` / `ctx.auth.listOrganizationMemberships()`
   *   in `@schemavaults/auth-server-sdk`).
   * @returns A promise resolving to a readonly array of OrganizationMembershipRoleDetails
   */
  listMyOrganizationMemberships: () => Promise<
    readonly OrganizationMembershipRoleDetails[]
  >;

  /**
   * @name listMyConnectedApps
   * @description The third-party client applications the current user
   *   authorized (`GET /api/me/connected-apps`, newest first), with the API
   *   scopes granted to each. Only available on the auth server's own frontend.
   */
  listMyConnectedApps: () => Promise<ConnectedApp[]>;

  /**
   * @name revokeMyAppScopeConsent
   * @description Withdraws one API scope the current user granted a client
   *   application, revoking the app's access tokens for that scope's API
   *   server. The app stays authorized. Only available on the auth server's
   *   own frontend.
   */
  revokeMyAppScopeConsent: (
    app_id: AppId,
    api_server_scope_id: string,
  ) => Promise<RevokeMyAppScopeConsentResult>;

  /**
   * @name revokeClientApplicationAuthorization
   * @description Removes the current user's authorization of a client
   *   application (`DELETE /api/apps/[app_id]/authorize`): its API scope
   *   grants go with it, and its tokens issued for the user are revoked.
   *   Signing in to the app asks for consent again. Only available on the
   *   auth server's own frontend.
   */
  revokeClientApplicationAuthorization: (
    app_id: AppId,
  ) => Promise<RevokeClientApplicationAuthorizationResult>;

  /**
   * @param feature_name Name of the feature to check if supported
   * @returns true if support, false otherwise
   */
  supports: (feature_name: string) => boolean;
}
