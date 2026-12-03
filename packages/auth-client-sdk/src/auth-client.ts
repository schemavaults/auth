// auth-client.ts
// @schemavaults/auth-client-sdk

import { z } from "zod";
import {
  PKCE_ProofKeyManager,
  type CodeVerifierWithDetails,
  type CodeChallengeWithDetails,
  type UserData,
  type AccessToken,
  type RefreshToken,
  createAudienceSchema,
  createAudienceListSchema,
  type SuccessfullyGeneratedTokensRecord,
  type AuthenticateResult,
  type MfaFactorType,
  type MfaStatusResponse,
  type MfaFactorStatusResponse,
  type MfaEnrollResponse,
  type MfaVerifyEnrollmentResponse,
  type MfaProof,
  type WebauthnEnrollOptionsResponse,
  type WebauthnCredentialSummary,
  type WebauthnAuthenticationOptionsResponse,
  type WebauthnRegistrationResponse,
  type OrganizationMembershipRoleDetails,
  isValidErrorId,
  type SchemaVaultsAuthErrorId,
  DEFAULT_AUTH_SCOPE,
  formatScope,
  type ScopeInput,
} from "@schemavaults/auth-common";
import type { ISchemaVaultsAuthClientAdapter } from "@/types/ISchemaVaultsAuthClientAdapter";
import type { IAuthClientConstructorOptions } from "@/types/IAuthClientConstructorOptions";
import { sendAuthenticateRequest } from "@/lib/send-authenticate-request";
import {
  verifyMfaChallenge as verifyMfaChallengeFn,
  enrollTotp as enrollTotpFn,
  confirmTotpEnrollment as confirmTotpEnrollmentFn,
  removeFactor as removeFactorFn,
  regenerateRecoveryCodes as regenerateRecoveryCodesFn,
  getMfaStatus as getMfaStatusFn,
  getMfaStatusForFactorType as getMfaStatusForFactorTypeFn,
  beginWebauthnEnrollment as beginWebauthnEnrollmentFn,
  confirmWebauthnEnrollment as confirmWebauthnEnrollmentFn,
  listWebauthnCredentials as listWebauthnCredentialsFn,
  removeWebauthnFactor as removeWebauthnFactorFn,
  getWebauthnStepUpOptions as getWebauthnStepUpOptionsFn,
  getWebauthnAuthenticationOptions as getWebauthnAuthenticationOptionsFn,
} from "@/lib/mfa";
import type { Credentials } from "@/types/credentials";
import type { ISchemaVaultsAuthClient } from "@/types/ISchemaVaultsAuthClient";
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
import type {
  AuthClientEvent,
  OnAuthStateChangedListenerRef,
} from "@/lib/auth-client-events";
import type { AcquireAccessTokenOptions } from "@/types/acquire-access-token-options";
import type { AuthenticateWithRedirectOptions } from "@/types/authenticate-with-redirect-options";
import {
  type ApiServerId,
  type AppId,
  appIdSchema,
  type SchemaVaultsAppEnvironment,
  schemaVaultsAppEnvironmentSchema,
  type SchemaVaultsApp,
  type SchemaVaultsAppCreationRequest,
  type SchemaVaultsApiServerCreationRequest,
  type SchemaVaultsApiServerDefinition,
  type SchemaVaultsApiServerDomainRef,
  type SchemaVaultsAppDomainRef,
  type SchemaVaultsAppCallbackUrlRef,
  type ListAppsQueryResponse,
  type ListAppsQueryType,
  type ListApiServersQueryResponse,
  type ListApiServersQueryType,
  DEFAULT_AUTH_SERVER_APP_ID,
} from "@schemavaults/app-definitions";
import type { PaginationOptions } from "@schemavaults/auth-common";
import type { AuthenticationOutcomeType } from "@/lib/authentication-outcome-type";
import type { IAcquireAccessTokenFnOptions } from "@/lib/acquire-access-token";
import { AUTH_CLIENT_SDK_VERSION } from "@/generated/version";
import authenticateWithRedirect from "@/lib/authenticate-with-redirect";
import {
  UNRECORDED_SIGN_IN_AUTHORIZATION_REQUEST,
  isSignInAuthorizationRequestCovered,
  parseAuthorizationParams,
  resolveSignInAuthorizationRequest,
} from "@/lib/authorization-params";
import type {
  AuthorizationParams,
  SignInAuthorizationRequest,
} from "@/types/authorization-params";
import { resolveNextHref, withNextHref } from "@/lib/next-href";
import checkIfAuthenticatedWithServer from "@/lib/check-if-authenticated-with-server";
import exchangeAuthTokens from "@/lib/exchange-auth-tokens";
import handleSuccessfulAuthentication from "@/lib/handle-successful-authentication";
import handleSuccessfulExchangeAuthTokensResponse from "@/lib/handle-successful-exchange-auth-tokens-response";
import isSameUserData from "@/lib/is-same-user-data";
import { ClientErrorReporter } from "@/lib/telemetry/client-error-reporter";
import type { ReportErrorOptions } from "@/lib/telemetry/build-client-error-report";
import { isExpectedAuthClientError } from "@/lib/telemetry/expected-errors";

/**
 * The SchemaVaultsAuthClient is a client SDK for the SchemaVaults Auth Server
 * It is used to authenticate users, store tokens, and manage user data
 * @name SchemaVaultsAuthClient
 * @alias AuthClient
 * @author jalexw
 * @implements ISchemaVaultsAuthClient
 */
export class SchemaVaultsAuthClient
  extends EventTarget
  implements ISchemaVaultsAuthClient
{
  private readonly _adapter: ISchemaVaultsAuthClientAdapter;

  private readonly environment: SchemaVaultsAppEnvironment;

  // URL of @schemavaults/auth-server
  private readonly _auth_server_url: string;

  // Where to send user once they are logged in & have acquired a refresh token
  private readonly _successful_authentication_redirect_uri: string | undefined;
  // Where to send the user after they log out
  private readonly _successful_logout_redirect_uri: string | undefined;
  // Where to send the user to trade an authorization code + code verifier for a refresh token
  private readonly _authorize_uri: string | undefined;
  // Where to send the user when an SDK-driven flow needs to surface an error page
  private readonly _error_page_uri: string;

  private readonly _app_id: string; // Undefined on the auth-server, set from 3rd party client

  // The auth server deployment's own app id (white-label deployments override
  // the default via the 'auth_server_app_id' constructor option)
  private readonly _auth_server_app_id: string;

  private listeners: Map<string, OnAuthStateChangedListenerRef> = new Map();

  private readonly DEBUG: boolean;

  private get debug(): boolean {
    return this.DEBUG;
  }

  private readonly _default_audiences: readonly string[];

  // The authorization request login() / register() make unless the call
  // passes its own scope / resource (the 'authorization_params' option)
  private readonly _authorization_params: AuthorizationParams | undefined;

  private readonly _invite_code_required: boolean;

  // Sends the errors of the SDK's own flows (and `reportError()`) to the auth
  // server, unless the 'disable_telemetry' constructor option is set
  private readonly _errorReporter: ClientErrorReporter;

  // Initialize the auth client
  constructor(opts: IAuthClientConstructorOptions) {
    // Set up event emitter
    super();

    // First, parse the environment
    const parsed_app_env = schemaVaultsAppEnvironmentSchema.safeParse(
      opts.app_env,
    );
    if (!parsed_app_env.success) {
      console.error(parsed_app_env.error);
      throw new Error(
        "Invalid app environment option (`app_env`) for auth client to run in!",
      );
    } else {
      this.environment = parsed_app_env.data;
    }

    if (typeof opts.debug === "boolean") {
      this.DEBUG = opts.debug;
    } else {
      // debug state was not explicitly supplied!
      if (
        this.environment === "development" ||
        this.environment === "test" ||
        this.environment === "staging"
      ) {
        this.DEBUG = true;
      } else {
        this.DEBUG = false;
      }
    }

    if (this.DEBUG) {
      console.log("[SchemaVaultsAuthClient] Initializing with DEBUG = true!");
    }

    // Set up framework adapter
    this._adapter = opts.adapter;

    // Auth Server URI is a required prop
    if (typeof opts.auth_server_url !== "string" || !opts.auth_server_url) {
      throw new Error(
        "`auth_server_url` is a required option to initalize the SchemaVaultsAuthClient",
      );
    }

    // Set up auth client options
    this._auth_server_url = opts.auth_server_url satisfies string;
    if (this.environment === "production" || this.environment === "staging") {
      // Ensure HTTPS
      if (!opts.auth_server_url.startsWith("https://")) {
        throw new Error("Auth Server URI must use HTTPS in production!");
      }
    }

    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] auth_server_url: '${this.auth_server_url}'`,
      );
    }

    if (this.DEBUG) {
      let currentUrl: string | undefined = undefined;
      try {
        // @ts-expect-error Window is not defined in Node.js, this may not be in a browser environment
        if (typeof window === "object" && !!window) {
          // @ts-expect-error Window is not defined in Node.js, this may not be in a browser environment
          currentUrl = window.location.href;
        }
      } catch (e: unknown) {
        void e; /** no-op */
      }
      if (typeof currentUrl === "string") {
        // Successfully loaded current url
        console.log(
          `[SchemaVaultsAuthClient] Initializing auth client${
            typeof currentUrl === "string"
              ? ` (from current url: "${currentUrl}")`
              : ""
          } for auth server: `,
          this.auth_server_url,
        );
      }
    }

    // Get frontend client app ID
    const parsed_app_id = appIdSchema.safeParse(opts.app_id);
    if (!parsed_app_id.success) {
      throw new Error(
        "Invalid app ID received for @schemavaults/auth-client-sdk initialization",
      );
    }
    this._app_id = parsed_app_id.data;
    console.assert(
      typeof this._app_id === "string",
      "App ID that this auth client is running for should be a string after being parsed!",
    );

    // Get the auth server deployment's own app ID (defaults to "schemavaults-auth")
    if (
      typeof opts.auth_server_app_id === "string" &&
      opts.auth_server_app_id.length > 0
    ) {
      const parsed_auth_server_app_id = appIdSchema.safeParse(
        opts.auth_server_app_id,
      );
      if (!parsed_auth_server_app_id.success) {
        throw new Error(
          "Invalid 'auth_server_app_id' received for @schemavaults/auth-client-sdk initialization",
        );
      }
      this._auth_server_app_id = parsed_auth_server_app_id.data;
    } else {
      this._auth_server_app_id = DEFAULT_AUTH_SERVER_APP_ID;
    }

    // Get redirect URLS (optional, non-web clients will not be redirected if not provided)
    this._successful_authentication_redirect_uri =
      opts.successful_authentication_redirect_uri;
    if (!this._successful_authentication_redirect_uri) {
      throw new Error(
        `'successful_authentication_redirect_uri' is required for PKCE login flow`,
      );
    }
    this._successful_logout_redirect_uri = opts.successful_logout_redirect_uri;

    if (
      typeof opts.authorize_uri !== "string" &&
      typeof opts.authorize_uri !== "undefined"
    ) {
      throw new Error(
        `Expected 'authorize_uri' to be a string or undefined, received type '${typeof opts.authorize_uri}'`,
      );
    }
    this._authorize_uri = opts.authorize_uri;

    if (
      typeof opts.error_page_uri !== "string" &&
      typeof opts.error_page_uri !== "undefined"
    ) {
      throw new Error(
        `Expected 'error_page_uri' to be a string or undefined, received type '${typeof opts.error_page_uri}'`,
      );
    }
    this._error_page_uri =
      typeof opts.error_page_uri === "string" && opts.error_page_uri.length > 0
        ? opts.error_page_uri
        : "/auth/error";

    // Get default audiences
    // E.g. the web app has https://registry.schemavaults.com('s app ID) as an audience
    this._default_audiences = opts.default_audiences ?? [];

    // The default authorization request of login() / register()
    this._authorization_params = parseAuthorizationParams(
      opts.authorization_params,
    );

    // Should we require an invite code?
    this._invite_code_required =
      typeof opts.invite_code_required === "boolean"
        ? opts.invite_code_required
        : true;

    // Error reporting (on unless the app maintainer opts out)
    if (
      typeof opts.disable_telemetry !== "boolean" &&
      typeof opts.disable_telemetry !== "undefined"
    ) {
      throw new Error(
        `Expected 'disable_telemetry' to be a boolean or undefined, received type '${typeof opts.disable_telemetry}'`,
      );
    }
    this._errorReporter = new ClientErrorReporter({
      adapter: this._adapter,
      auth_server_url: this._auth_server_url,
      client_app_id: this._app_id,
      app_env: this.environment,
      sdk_version: AUTH_CLIENT_SDK_VERSION,
      disabled: opts.disable_telemetry === true,
      debug: this.DEBUG,
      getCurrentUid: (): string | null => this._adapter.getUserData()?.uid ?? null,
    });
    if (this.DEBUG && opts.disable_telemetry === true) {
      console.log(
        "[SchemaVaultsAuthClient] Telemetry disabled: errors will not be reported to the auth server.",
      );
    }

    // Set up auth state change listener
    this.addEventListener(
      "authStateChanged" as const satisfies AuthClientEvent,
      this.handleAuthStateChange.bind(this),
    );

    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] Successfully initialized! End of constructor()`,
      );
    }
  }

  /**
   * @name handleAuthStateChange()
   * @description Loops over attached listeners and calls each one
   * @see this.listeners
   */
  private handleAuthStateChange(): void {
    if (this.DEBUG) {
      console.log("[handleAuthStateChange] Triggering listeners...");
    }
    for (const [listener_id, listener_ref] of this.listeners.entries()) {
      if (listener_id !== listener_ref.id) {
        throw new Error("[handleAuthStateChange] Listener ID mismatch");
      }
      try {
        if (this.debug) {
          console.log(
            `[handleAuthStateChange] Triggering listener with ID "${listener_id}"...`,
          );
        }
        listener_ref.listener();
      } catch (e: unknown) {
        console.error(
          `Error thrown from onAuthStateChange listener with ID "${listener_id}":`,
          e,
        );
        throw new Error(
          `[handleAuthStateChange] Error thrown from onAuthStateChange listener with ID "${listener_id}"`,
        );
      }
    }
  }

  /**
   * @name adapter
   * @description Returns the adapter instance used by the auth client.
   * @type ISchemaVaultsAuthClientAdapter
   */
  private get adapter(): ISchemaVaultsAuthClientAdapter {
    return this._adapter;
  }

  /**
   * @description Getter for the package version of this @schemavaults/auth-client-sdk version
   */
  public get version(): string {
    return AUTH_CLIENT_SDK_VERSION;
  }

  /**
   * @name telemetryEnabled
   * @description Whether errors are reported to the auth server (false when
   *   the client was constructed with `disable_telemetry: true`).
   */
  public get telemetryEnabled(): boolean {
    return this._errorReporter.enabled;
  }

  /**
   * @name reportError
   * @description Report an error to the auth server's client error intake
   *   (`POST /api/client-errors/{app_id}`), where platform administrators can
   *   browse it. The SDK already reports the failures of its own flows; use
   *   this for the app's own errors. Fire and forget: never throws, and does
   *   nothing when the client was constructed with `disable_telemetry: true`.
   *   Only the error's name, message and stack, the page's origin and path,
   *   the signed-in user's uid and the given `context` are sent, with
   *   credentials (tokens, passwords, `Authorization` values) redacted.
   */
  public reportError(error: unknown, opts?: ReportErrorOptions): void {
    this._errorReporter.report(error, opts);
  }

  /**
   * Runs one of the SDK's auth flows, reporting what it throws (except
   * expected session lifecycle errors, e.g. nobody being signed in) before
   * rethrowing it unchanged.
   */
  private async withErrorReporting<T>(
    operation: string,
    task: () => Promise<T>,
  ): Promise<T> {
    try {
      return await task();
    } catch (e: unknown) {
      if (!isExpectedAuthClientError(e)) {
        this._errorReporter.report(e, { operation });
      }
      throw e;
    }
  }

  public get app_id(): AppId {
    if (!this._app_id || typeof this._app_id !== "string") {
      throw new Error(
        "Frontend client application ID not set for auth client!",
      );
    }
    return this._app_id satisfies string;
  }

  // PKCE: Proof Key for Code Exchange
  // https://datatracker.ietf.org/doc/html/rfc7636
  // The client generates a code verifier and a code challenge
  // The code verifier is stored securely within the client
  // The code challenge is sent to the auth server
  // The auth server will hash the code challenge and compare it to the code verifier
  public storeCodeVerifier(
    code_verifier: string,
    challenge_time: number,
  ): void {
    // Store the code verifier in a secure location
    // This should be kept securely within the SDK
    // https://datatracker.ietf.org/doc/html/rfc7636#section-4.1

    const now = Date.now();
    if (!challenge_time || typeof challenge_time !== "number") {
      throw new Error("Invalid challenge_time; not a number");
    } else if (challenge_time > now) {
      throw new Error("Invalid challenge_time; in the future");
    }

    // Store within a cookie that can only be accessed by the SDK
    this.adapter.storeCodeVerifier(code_verifier, challenge_time);
    return;
  }

  // OAuth2 `state` CSRF-nonce storage wrappers. Lifecycle mirrors the
  // code-verifier wrappers above.
  private storeOAuth2State(state: string, challenge_time: number): void {
    const now = Date.now();
    if (!challenge_time || typeof challenge_time !== "number") {
      throw new Error("Invalid challenge_time; not a number");
    } else if (challenge_time > now) {
      throw new Error("Invalid challenge_time; in the future");
    }
    if (typeof state !== "string" || state.length === 0) {
      throw new TypeError("Expected 'state' to be a non-empty string");
    }
    this.adapter.storeOAuth2State(state, challenge_time);
  }

  private loadOAuth2State(challenge_time: number): string | null {
    const now = Date.now();
    if (!challenge_time || typeof challenge_time !== "number") {
      throw new Error("Invalid challenge_time; not a number");
    } else if (challenge_time > now) {
      throw new Error("Invalid challenge_time; in the future");
    } else if (now - challenge_time > PKCE_ProofKeyManager.max_age) {
      throw new Error("OAuth2 state has expired");
    }
    return this.adapter.loadOAuth2State(challenge_time);
  }

  // Login replay-nonce storage wrappers. Lifecycle mirrors the OAuth2
  // `state` wrappers above.
  private storeOidcNonce(nonce: string, challenge_time: number): void {
    const now = Date.now();
    if (!challenge_time || typeof challenge_time !== "number") {
      throw new Error("Invalid challenge_time; not a number");
    } else if (challenge_time > now) {
      throw new Error("Invalid challenge_time; in the future");
    }
    if (typeof nonce !== "string" || nonce.length === 0) {
      throw new TypeError("Expected 'nonce' to be a non-empty string");
    }
    this.adapter.storeOidcNonce(nonce, challenge_time);
  }

  private loadOidcNonce(challenge_time: number): string | null {
    const now = Date.now();
    if (!challenge_time || typeof challenge_time !== "number") {
      throw new Error("Invalid challenge_time; not a number");
    } else if (challenge_time > now) {
      throw new Error("Invalid challenge_time; in the future");
    } else if (now - challenge_time > PKCE_ProofKeyManager.max_age) {
      throw new Error("Login nonce has expired");
    }
    return this.adapter.loadOidcNonce(challenge_time);
  }

  // `next_href` storage wrapper (see `login()`). Adapters predating it
  // lack the methods; the destination is then dropped.
  private storeNextHref(next_href: string, challenge_time: number): void {
    if (typeof this.adapter.storeNextHref !== "function") {
      if (this.DEBUG) {
        console.warn(
          "[SchemaVaultsAuthClient] The auth client adapter cannot store 'next_href'; the user will be sent to 'successful_authentication_redirect_uri' after signing in.",
        );
      }
      return;
    }
    this.adapter.storeNextHref(next_href, challenge_time);
  }

  // Sign-in authorization request storage (see `needsReauthorization()`).
  // Adapters predating it lack the methods; sessions are then never reported
  // as needing re-authorization.
  private storeAuthorizationRequest(
    request: SignInAuthorizationRequest,
    challenge_time: number,
  ): void {
    this.adapter.storeAuthorizationRequest?.(request, challenge_time);
  }

  // Once a redirect flow's code is redeemed: its authorization request
  // becomes the session's. A flow without one on record (started by an older
  // SDK, or its storage failed) leaves the session unrecorded.
  private recordSessionAuthorizationRequest(challenge_time: number): void {
    const { adapter } = this;
    if (
      typeof adapter.loadAuthorizationRequest !== "function" ||
      typeof adapter.storeSessionAuthorizationRequest !== "function"
    ) {
      return;
    }
    try {
      const request: SignInAuthorizationRequest | null =
        adapter.loadAuthorizationRequest(challenge_time);
      adapter.clearAuthorizationRequest?.(challenge_time);
      if (request) {
        adapter.storeSessionAuthorizationRequest(request);
      } else {
        adapter.clearSessionAuthorizationRequest?.();
      }
    } catch (e: unknown) {
      console.error(
        "[SchemaVaultsAuthClient] Failed to record the session's sign-in authorization request: ",
        e,
      );
    }
  }

  /**
   * Whether the signed-in session's sign-in asked for less than the client's
   * `authorization_params` name: a scope they list, or the API scopes of
   * their `resource`. That is a session signed in before the app named them
   * (or by an SDK that did not record sign-ins, taken to have asked for the
   * default scope). Such a session needs a new authorization request:
   * `login()`, which the auth server answers without asking for a password
   * while its own session lasts, showing its consent screen for the scopes
   * the user has not granted yet. A user who declined scopes on that screen
   * is not asked again: sessions are judged by what their sign-in asked for.
   * The React provider calls `login()` for such sessions by itself.
   * @returns false without `authorization_params`, a session, or an adapter
   * that records sign-ins, and on the auth server's own frontend.
   */
  public needsReauthorization(): boolean {
    const { adapter } = this;
    if (
      this.isClientForAuthServer ||
      !this._authorization_params ||
      typeof adapter.loadSessionAuthorizationRequest !== "function" ||
      !this.isAuthenticated
    ) {
      return false;
    }
    let session: SignInAuthorizationRequest | null;
    try {
      session = adapter.loadSessionAuthorizationRequest();
    } catch (e: unknown) {
      console.error(
        "[SchemaVaultsAuthClient] Failed to load the session's sign-in authorization request: ",
        e,
      );
      return false;
    }
    return !isSignInAuthorizationRequestCovered(
      session ?? UNRECORDED_SIGN_IN_AUTHORIZATION_REQUEST,
      resolveSignInAuthorizationRequest(undefined, this._authorization_params),
    );
  } // needsReauthorization()

  public consumeNextHref(challenge_time: number): string | null {
    if (
      typeof challenge_time !== "number" ||
      !Number.isFinite(challenge_time) ||
      typeof this.adapter.loadNextHref !== "function"
    ) {
      return null;
    }
    let stored: string | null = null;
    try {
      stored = this.adapter.loadNextHref(challenge_time);
      this.adapter.clearNextHref?.(challenge_time);
    } catch (e: unknown) {
      console.error("[SchemaVaultsAuthClient] Failed to load next_href: ", e);
      return null;
    }
    if (Date.now() - challenge_time > PKCE_ProofKeyManager.max_age) {
      return null;
    }
    // Re-validated: storage is the page's own, but it is still input.
    return resolveNextHref(stored);
  } // consumeNextHref()

  // Load the code verifier from a secure location
  public loadCodeVerifier(challenge_time: number): string | null {
    const now = Date.now();
    if (!challenge_time || typeof challenge_time !== "number") {
      throw new Error("Invalid challenge_time; not a number");
    } else if (challenge_time > now) {
      throw new Error("Invalid challenge_time; in the future");
    } else if (now - challenge_time > PKCE_ProofKeyManager.max_age) {
      throw new Error("Code verifier has expired");
    }

    if (this.environment === "development") {
      console.log(
        "[SchemaVaultsAuthClient::loadCodeVerifier()] Loading code verifier...",
      );
    }

    const code_verifier = this.adapter.loadCodeVerifier(challenge_time);
    if (
      typeof code_verifier === "string" &&
      code_verifier.startsWith("deleted-at-")
    ) {
      throw new Error(
        "A code verifier with that challenge time has already been used & deleted!",
      );
    }

    if (this.environment === "development") {
      if (code_verifier) {
        console.log(
          "[SchemaVaultsAuthClient::loadCodeVerifier()] Loaded code verifier:",
          code_verifier,
        );
      } else {
        console.warn(
          "[SchemaVaultsAuthClient::loadCodeVerifier()] Failed to load code verifier!",
        );
      }
    }
    if (!code_verifier) return null;
    return code_verifier;
  }

  public async generateCodeChallenge(
    challenge_time: number = Date.now(),
  ): Promise<CodeChallengeWithDetails> {
    const code_verifier: CodeVerifierWithDetails =
      PKCE_ProofKeyManager.createCodeVerifier(challenge_time);
    const pkce = new PKCE_ProofKeyManager(code_verifier);
    const code_challenge = await pkce.getCodeChallenge();
    if (typeof code_challenge.challenge_time !== "number") {
      throw new Error(
        "Expected challenge_time to be set (from input code_verifier",
      );
    } else if (
      typeof code_challenge.code_challenge_method !== "string" ||
      code_challenge.code_challenge_method !== "S256"
    ) {
      throw new Error("Expected code_challenge_method to be set to S256");
    }
    code_challenge.code_challenge_method satisfies "S256";

    this.storeCodeVerifier(
      code_verifier.code_verifier satisfies string,
      code_challenge.challenge_time,
    );
    return code_challenge;
  }

  private async authenticateWithRedirect(
    type: "login" | "register",
    opts?: AuthenticateWithRedirectOptions,
  ) {
    if (
      !this.authorize_uri ||
      typeof this.authorize_uri !== "string" ||
      this.authorize_uri.length === 0
    ) {
      throw new TypeError("Failed to resolve 'authorize_uri'!");
    }
    const request: SignInAuthorizationRequest =
      resolveSignInAuthorizationRequest(opts, this._authorization_params);
    return await authenticateWithRedirect({
      type,
      adapter: this.adapter,
      auth_server_url: this.auth_server_url,
      client_app_id: this._app_id,
      storeCodeVerifier: this.storeCodeVerifier.bind(this),
      storeOAuth2State: this.storeOAuth2State.bind(this),
      storeOidcNonce: this.storeOidcNonce.bind(this),
      storeNextHref: this.storeNextHref.bind(this),
      storeAuthorizationRequest: this.storeAuthorizationRequest.bind(this),
      environment: this.environment,
      authorize_uri: this.authorize_uri,
      scope: request.scope,
      ...(request.resource ? { resource: request.resource } : {}),
      next_href: resolveNextHref(opts?.next_href),
      debug: this.debug,
    });
  }

  public async login(opts?: AuthenticateWithRedirectOptions): Promise<void> {
    if (this.isClientForAuthServer) {
      return await this.adapter.redirect(
        withNextHref("/auth/login", opts?.next_href),
      );
    }

    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] Attempting to sign in with redirect...",
      );
    }
    try {
      return await this.withErrorReporting("login", () =>
        this.authenticateWithRedirect("login", opts),
      );
    } catch (e: unknown) {
      console.error("Failed to authenticate with redirect to login: ", e);
      if (e instanceof Error) throw e;
      throw new Error("Failed to authenticate with redirect to login!");
    }
  } // login()

  public async signInWithDeviceAuthorization(
    options: SignInWithDeviceAuthorizationOptions,
  ): Promise<void> {
    if (this.isClientForAuthServer) {
      throw new Error(
        "The auth server's own client signs in on its login page, not with the device authorization grant",
      );
    }
    // The same scope / resource defaults as login() (`authorization_params`).
    const request: SignInAuthorizationRequest = resolveSignInAuthorizationRequest(
      {
        ...(options.scope !== undefined ? { scope: options.scope } : {}),
        ...(options.resource !== undefined ? { resource: options.resource } : {}),
      },
      this._authorization_params,
    );
    const signIn = await import("@/lib/device-authorization/sign-in-with-device-authorization").then(
      (m) => m.signInWithDeviceAuthorization,
    );
    // An abort is the app's own decision: rethrown, never reported.
    let aborted: { reason: unknown } | null = null;
    await this.withErrorReporting("signInWithDeviceAuthorization", async () => {
      try {
        await signIn({
          options: {
            ...options,
            scope: request.scope,
            ...(request.resource ? { resource: request.resource } : {}),
          },
          default_scope: request.scope,
          defaultTokenAudiences: this.defaultTokenAudiences,
          auth_server_url: this.auth_server_uri,
          client_app_id: this.app_id,
          environment: this.environment,
          adapter: this.adapter,
          auth_server_app_id: this._auth_server_app_id,
          debug: this.DEBUG,
          storeRefreshToken: this.storeRefreshToken.bind(this),
          storeMultipleAccessTokens: this.storeMultipleAccessTokens.bind(this),
          exchangeAuthTokens: this.exchangeAuthTokens.bind(this),
          fetchUserData: this.fetchUserDataFromServer.bind(this),
          storeUserData: this.storeUserData.bind(this),
          onSessionEstablished: () => {
            try {
              this.adapter.storeSessionAuthorizationRequest?.(request);
            } catch (e: unknown) {
              console.error(
                "[SchemaVaultsAuthClient] Failed to record the session's sign-in authorization request: ",
                e,
              );
            }
          },
          triggerAuthStateChanged: this.triggerAuthStateChanged.bind(this),
        });
      } catch (e: unknown) {
        if (options.signal?.aborted) {
          aborted = { reason: e };
          return;
        }
        throw e;
      }
    });
    if (aborted !== null) {
      throw (aborted as { reason: unknown }).reason;
    }
  } // signInWithDeviceAuthorization()

  public async register(opts?: AuthenticateWithRedirectOptions): Promise<void> {
    if (this.isClientForAuthServer) {
      return await this.adapter.redirect(
        withNextHref("/auth/register", opts?.next_href),
      );
    }

    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] Attempting to register with redirect...",
      );
    }
    try {
      return await this.withErrorReporting("register", () =>
        this.authenticateWithRedirect("register", opts),
      );
    } catch (e: unknown) {
      console.error("Failed to authenticate with redirect to register: ", e);
      if (e instanceof Error) throw e;
      throw new Error("Failed to authenticate with redirect to register!");
    }
  } // register()

  private triggerAuthStateChanged(): void {
    const eventType = "authStateChanged" as const satisfies AuthClientEvent;
    const changeEvent = new Event(eventType);
    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] triggerAuthStateChanged() - Dispatching event of type ${eventType}`,
      );
    }
    this.dispatchEvent(changeEvent);
  } // triggerAuthStateChanged()

  private storeMultipleAccessTokens(
    access_tokens: Record<ApiServerId, AccessToken | "AS_HTTP_ONLY_COOKIE">,
  ): void {
    const newAccessTokenAudiences: string[] = Object.keys(access_tokens);
    newAccessTokenAudiences.forEach((audience: string): void => {
      // store each access token
      const accessToken: AccessToken | "AS_HTTP_ONLY_COOKIE" | undefined =
        access_tokens[audience];
      if (!accessToken) {
        throw new TypeError(`Missing access token for audience "${audience}"`);
      }
      if (typeof accessToken === "object" && accessToken.type === "access") {
        if (audience !== accessToken.aud) {
          throw new Error(
            "Record key does not match access token audience field",
          );
        }
        this.storeAccessToken(audience, accessToken);
        return;
      } else if (
        typeof accessToken === "string" &&
        accessToken === "AS_HTTP_ONLY_COOKIE"
      ) {
        throw new Error(
          "Unimplemented; handling for HTTP-only Cookie Access Tokens is not implemented yet!",
        );
      } else {
        throw new TypeError(
          `Invalid access token type for audience "${audience}"`,
        );
      }
    });
  }

  /**
   * @name isClientForAuthServer
   * @description Determines whether this client is running on the frontend of the authentication server app
   * (only the auth server can acquire access tokens for the auth server apis, as a security feature)
   */
  private get isClientForAuthServer(): boolean {
    if (this.app_id === this._auth_server_app_id) {
      return true;
    }
    return false;
  }

  private get defaultTokenAudiences(): string | string[] {
    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] Loading default token audiences...",
      );
    }

    let defaults: string[] = [];

    if (this.isClientForAuthServer) {
      defaults.push(this.auth_server_url);
    }

    defaults.push(...this._default_audiences);

    if (defaults.length === 0) {
      // Supported configuration: token grants sent with an empty audience
      // list mint a refresh token (and user data) but no access tokens.
      if (this.DEBUG) {
        console.log(
          "[SchemaVaultsAuthClient] No default token audiences set for auth client!",
        );
      }
      return [];
    }

    // Created lazily (not at module scope) so that the app environment and
    // auth-server URL are resolved at call time from this client's config.
    // The configured URL/app id are injected because browser bundles can't
    // read the SCHEMAVAULTS_AUTH_SERVER_URL / _APP_ID env vars (white-label
    // deployments would otherwise fail validation against the defaults).
    const audienceSchemaOverrides = {
      auth_server_url: this._auth_server_url,
      auth_server_app_id: this._auth_server_app_id,
    } as const;
    const defaultTokenAudiencesSchema = z.union([
      createAudienceSchema(z, this.environment, audienceSchemaOverrides),
      createAudienceListSchema(z, this.environment, audienceSchemaOverrides),
    ]);
    const parsed = defaultTokenAudiencesSchema.safeParse(
      defaults.length === 1 ? defaults[0] : defaults,
    );
    if (!parsed.success) {
      console.error(
        "Failed to validate list of token audiences: ",
        parsed.error,
      );
      throw new Error(
        "Failed to acquire list of default token audiences. You want to acquire access tokens without sending them anywhere? Get out of here goofball",
      );
    }

    const output = parsed.data;

    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] Loaded default token audiences:",
        output,
      );
    }

    return output;
  }

  public async loadSavedAuthorizationCodeVerifiers(): Promise<
    Record<number, string>
  > {
    const codeVerifiers: Record<number, string> =
      this.adapter.loadCodeVerifiers();
    return codeVerifiers;
  } // loadSavedAuthorizationCodeVerifiers()

  public async handleSuccessfulAuthentication(
    authorization_code: string,
    challenge_time: number,
    code_verifier?: string,
    received_state?: string | null,
    expected_nonce?: string | null,
    received_iss?: string | null,
  ): Promise<void> {
    // Recompute the `redirect_uri` we sent at issuance so the token
    // endpoint's exact-string binding check has a value to match. In the
    // redirect flow the SDK built `redirect_uri = absolute(authorize_uri)`
    // before sending the user to the auth server; we rebuild it from the
    // same inputs here. In the account-page flow no third-party callback
    // is involved, so `redirect_uri` is null.
    const isRedirectFlow: boolean =
      typeof code_verifier !== "string" || code_verifier.length === 0;
    let redirect_uri: string | null = null;
    if (isRedirectFlow) {
      const cfgAuthorizeUri = this._authorize_uri;
      if (typeof cfgAuthorizeUri === "string" && cfgAuthorizeUri.length > 0) {
        redirect_uri = cfgAuthorizeUri.startsWith("/")
          ? this.adapter.relativeUrlToAbsoluteUrl(cfgAuthorizeUri)
          : cfgAuthorizeUri;
      }
    }
    return await this.withErrorReporting("handleSuccessfulAuthentication", () =>
      handleSuccessfulAuthentication({
        authorization_code,
        challenge_time,
        code_verifier,
        received_state: received_state ?? null,
        received_iss: received_iss ?? null,
        expected_nonce: expected_nonce ?? null,
        redirect_uri,
        loadCodeVerifier: this.loadCodeVerifier.bind(this),
        loadOAuth2State: this.loadOAuth2State.bind(this),
        loadOidcNonce: this.loadOidcNonce.bind(this),
        auth_server_url: this.auth_server_uri,
        auth_server_app_id: this._auth_server_app_id,
        client_app_id: this.app_id,
        adapter: this.adapter,
        storeUserData: this.storeUserData.bind(this),
        storeRefreshToken: this.storeRefreshToken.bind(this),
        storeMultipleAccessTokens: this.storeMultipleAccessTokens.bind(this),
        exchangeAuthTokens: this.exchangeAuthTokens.bind(this),
        fetchUserData: this.fetchUserDataFromServer.bind(this),
        environment: this.environment,
        debug: this.DEBUG,
        triggerAuthStateChanged: this.triggerAuthStateChanged.bind(this),
        ...(isRedirectFlow
          ? {
              onSessionEstablished: () =>
                this.recordSessionAuthorizationRequest(challenge_time),
            }
          : {}),
        defaultTokenAudiences: this.defaultTokenAudiences,
      }),
    );
  } // handleSuccessfulAuthentication()

  /**
   * Loads the signed-in user's data from the auth server's whoami
   * endpoint, authenticated with the stored refresh token (cookie or
   * bearer). The OIDC token responses carry identity claims only; the
   * platform's full `UserData` is synced from here after every login
   * and token refresh.
   */
  private async fetchUserDataFromServer(): Promise<UserData | null> {
    return await checkIfAuthenticatedWithServer({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      client_app_id: this.app_id,
      auth_server_app_id: this._auth_server_app_id,
    });
  }

  public async logout(): Promise<void> {
    if (this.debug) {
      console.log("[SchemaVaultsAuthClient] logout()");
    }

    try {
      this.adapter.clearCodeVerifiers() satisfies void;
      (await this.adapter.clearAuthTokens()) satisfies void;
      this.adapter.clearUserData() satisfies void;
      this.adapter.clearSessionAuthorizationRequest?.();
    } catch (e: unknown) {
      console.error(e);
      const error = new Error("Failed to clear local data for logout", {
        cause: e,
      });
      this._errorReporter.report(error, { operation: "logout" });
      throw error;
    }

    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] logout() cleared local state, triggering auth state change event...",
      );
    }

    this.triggerAuthStateChanged();
    return;
  } // logout()

  public hasHttpOnlyRefreshToken(): boolean {
    if (typeof this.adapter.doesSupportHttpOnlyRefreshToken !== "function") {
      return false;
    }
    if (!this.adapter.doesSupportHttpOnlyRefreshToken()) {
      return false;
    }
    if (typeof this.adapter.hasHttpOnlyRefreshToken !== "function") {
      return false;
    }
    if (this.adapter.hasHttpOnlyRefreshToken()) {
      return true;
    }
    return false;
  } // hasHttpOnlyRefreshToken()

  public get auth_server_url(): string {
    if (this.secure && !this._auth_server_url.startsWith("https://")) {
      throw new Error("Auth server URL must use HTTPS in secure environments!");
    }
    return this._auth_server_url;
  }

  public get auth_server_uri(): string {
    return this.auth_server_url;
  }

  public get secure(): boolean {
    const env = this.environment;
    if (env === "development" || env === "test") {
      return false;
    } else {
      // staging + prod use https
      return true;
    }
  }

  /**
   * @name successful_authentication_redirect_uri
   * @description Where to send the user after successful authentication
   * @example "For example, maybe send them to their account dashboard: `/account`."
   */
  public get successful_authentication_redirect_uri(): string {
    let uri: string | undefined = this._successful_authentication_redirect_uri;
    if (typeof uri !== "string" && typeof uri !== "undefined") {
      throw new Error("Unexpected data type for redirect uri");
    }

    if (!uri) {
      throw new Error("No successful authentication redirect URI set");
    }

    if (uri.startsWith("/")) {
      uri = this.adapter.relativeUrlToAbsoluteUrl(uri);
    }

    const app_env: SchemaVaultsAppEnvironment = this.environment;
    if (app_env !== "development" && app_env !== "test") {
      if (!uri.startsWith("https://")) {
        console.error(
          `Redirect URI must use HTTPS in production, received: "${uri}"`,
        );
        throw new Error(
          "Redirect URI must use HTTPS in production environments!",
        );
      }
    }

    return uri;
  }

  public get authorize_uri(): string | undefined {
    return this._authorize_uri;
  }

  /**
   * @name error_page_uri
   * @description Path (or URL) of the error page on the hosting app.
   *   Defaults to "/auth/error". Override via the `error_page_uri`
   *   constructor option if the hosting app exposes its error page at
   *   a non-default path.
   */
  public get error_page_uri(): string {
    return this._error_page_uri;
  }

  /**
   * @name buildErrorPageUrl
   * @description Build a URL to the hosting app's error page, encoding the
   *   given HTTP-style error code and SchemaVaults auth `error_id`. The
   *   `error_id` is validated against the auth-common error catalog so
   *   callers can only build links the error page knows how to render.
   * @throws Error if `error_id` is not a known SchemaVaultsAuthErrorId
   */
  public buildErrorPageUrl(
    error_id: SchemaVaultsAuthErrorId,
    error_code: number = 500,
  ): string {
    if (!isValidErrorId(error_id)) {
      throw new Error(
        `[SchemaVaultsAuthClient] buildErrorPageUrl received unknown error_id "${error_id}". Expected one of the SchemaVaultsAuthErrorId values in the auth-common error catalog.`,
      );
    }
    if (
      typeof error_code !== "number" ||
      !Number.isInteger(error_code) ||
      error_code < 400 ||
      error_code >= 600
    ) {
      throw new RangeError(
        `[SchemaVaultsAuthClient] buildErrorPageUrl received error_code ${error_code}; expected an integer HTTP status in the 4xx-5xx range.`,
      );
    }
    const params = new URLSearchParams();
    params.set("error", `${error_code}`);
    params.set("error_id", error_id);
    const finalErrorPageUrl =
      `${this._error_page_uri}?${params.toString()}` as const;

    if (this.debug) {
      console.log(
        `[SchemaVaultsAuthClient] buildErrorPageUrl(${error_id}, ${error_code}) => "${finalErrorPageUrl}"`,
      );
    }

    return finalErrorPageUrl;
  }

  /**
   * @name storeRefreshToken(refresh_token)
   * @param refresh_token A 'RefreshToken' object to be stored
   * @returns nothing, after storing the refresh token via the adapter
   */
  private storeRefreshToken(refresh_token: RefreshToken): void {
    if (typeof refresh_token !== "object" || refresh_token.type !== "refresh") {
      throw new TypeError(
        "Expected 'refresh_token' to be an object with 'type' set to 'refresh'",
      );
    }

    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] storeRefreshToken(${JSON.stringify(refresh_token)})`,
      );
    }
    this.adapter.storeRefreshToken(refresh_token);
    return;
  }

  /**
   * @name storeAccessToken(access_token)
   * @param token_id The ID of the access token to be stored
   * @param access_token An  'AccessToken' object to be stored
   * @returns nothing, after storing the access token via the adapter
   */
  private storeAccessToken(token_id: string, access_token: AccessToken): void {
    if (typeof token_id !== "string" || token_id.length === 0) {
      throw new TypeError("Expected 'token_id' to be a non-empty string");
    } else if (
      typeof access_token !== "object" ||
      access_token.type !== "access"
    ) {
      throw new TypeError(
        "Expected 'access_token' to be an object with 'type' set to 'access'",
      );
    }

    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] storeAccessToken("${token_id}", ${JSON.stringify(access_token)})`,
      );
    }
    this.adapter.storeAccessToken(token_id, access_token);
    return;
  }

  public getAccessTokenFromCache(token_id: string): AccessToken | null {
    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient::getAccessTokenFromCache] Getting access token with ID "${token_id}" via adapter...`,
      );
    }
    const token: AccessToken | null = this.adapter.getAccessToken(token_id);
    if (this.DEBUG && !token) {
      console.warn(
        `[SchemaVaultsAuthClient::getAccessTokenFromCache] Cache lookup failed for access token with ID "${token_id}" via adapter...`,
      );
    }
    return token;
  }

  public getRefreshTokenFromCache(): RefreshToken | null {
    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] Getting access token from cache via adapter...`,
      );
    }
    if (
      typeof this.adapter.doesSupportHttpOnlyRefreshToken === "function" &&
      this.adapter.doesSupportHttpOnlyRefreshToken()
    ) {
      throw new Error(
        "Cannot get refresh token from cache when using HTTP-only cookie storage",
      );
    }

    const token: RefreshToken | null = this.adapter.getRefreshToken();
    if (this.DEBUG && !token) {
      if (!token) {
        console.warn(
          "[SchemaVaultsAuthClient] Cache lookup failed for refresh token!",
        );
      } else {
        console.log(
          "[SchemaVaultsAuthClient] Cache lookup success for refresh token: ",
          token,
        );
      }
    }
    return token ?? null;
  }

  /**
   * @name acquireAccessToken
   * @description Attempt to acquire an access token in order to communicate with a SchemaVaults resource server.
   * This will attempt to load a locally-saved refresh token in order to exchange it for an access token.
   * @see this.exchangeAuthTokens()
   */
  public async acquireAccessToken(
    opts: AcquireAccessTokenOptions,
  ): Promise<AccessToken> {
    return await this.withErrorReporting("acquireAccessToken", () =>
      this.acquireAccessTokenWithoutReporting(opts),
    );
  }

  private async acquireAccessTokenWithoutReporting(
    opts: AcquireAccessTokenOptions,
  ): Promise<AccessToken> {
    const auth_server_url: string = this.auth_server_url;
    if (opts.audience === auth_server_url && !this._auth_server_url) {
      throw new Error(
        `Client application '${this.app_id}' cannot acquire ` +
          `auth server URL ('${auth_server_url}') audience access tokens.`,
      );
    }

    let tradeRefreshTokenForAccessToken: (
      inputs: IAcquireAccessTokenFnOptions,
    ) => Promise<AccessToken>;
    try {
      tradeRefreshTokenForAccessToken =
        await import("@/lib/acquire-access-token").then((mod) => mod.default);
      if (typeof tradeRefreshTokenForAccessToken !== "function") {
        throw new Error(
          "Expected default export from 'acquire-access-token' module to be a function!",
        );
      }
    } catch (error) {
      console.error(
        "[SchemaVaultsAuthClient] Failed to import acquire-access-token module:",
        error,
      );
      throw new Error("Failed to import 'acquire-access-token' module");
    }

    const adapter: ISchemaVaultsAuthClientAdapter = this.adapter;
    // Serialized because redeeming the refresh token rotates it: a
    // concurrent exchange with the same token would be rejected as an
    // already-revoked replay. Queueing the whole acquire flow (not just
    // the exchange) means the refresh token is loaded after any
    // queued-ahead rotation, and later calls for an audience a preceding
    // exchange just populated hit the access-token cache instead of
    // re-exchanging.
    return await this.enqueueTokenExchange(() =>
      tradeRefreshTokenForAccessToken({
        opts,
        adapter,
        logout: this.logout.bind(this),
        exchangeAuthTokens: this.exchangeAuthTokens.bind(this),
        debug: this.debug,
      }),
    );
  }

  private storeUserData(userData: UserData): void {
    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] Attempting to cache user data VIA the platform adapter...",
      );
    }
    this.adapter.storeUserData(userData);
    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] Cached user data VIA the platform adapter.",
      );
    }
  }

  private getUserData(): UserData | null {
    if (this.DEBUG)
      console.log(
        "[SchemaVaultsAuthClient] Attempting to load cached user data VIA the platform adapter...",
      );

    let userData: UserData | null;
    try {
      userData = this.adapter.getUserData();
    } catch (e: unknown) {
      console.error(
        "Failed to use @schemavaults/auth-client-sdk platform adapter to load user data: ",
        e,
      );
      throw new Error(
        "Failed to load user data using @schemavaults/auth-client-sdk platform adapter",
      );
    }
    // note that user data can still be null/undefined here-- platform might be tryna say that there's no user data but no error

    if (this.DEBUG) {
      if (typeof userData === "object" && !!userData) {
        console.log(
          "[SchemaVaultsAuthClient] Successfully loaded user data VIA the platform adapter:",
          userData,
        );
      } else {
        // no user data, but not an error
        console.warn(
          "[SchemaVaultsAuthClient] Platform adapter returned no user data without indicating a failure-- user probably not logged in!",
        );
      }
    }

    return userData satisfies UserData | null;
  }

  protected getCurrentTimestamp(): number {
    return Date.now();
  }

  /**
   * @name isAuthenticated
   * @description Getter that returns true/false based on whether a user is currently signed into their account
   */
  public get isAuthenticated(): boolean {
    return this.adapter.hasRefreshToken();
  }

  /**
   * @name sendAuthenticateRequest
   * @description Send credentials to acquire an authorization code
   * @param authentication_type 'login' | 'register' | 'reset-password'
   * @param credentials Username/email/password/invite code
   * @param code_challenge A code challenge for Oauth2 PKCE flow. Allows ensuring that trading authorization code for refresh token is done by the client that initialized the attempt to acquire the authorization code!
   * @returns The parsed `AuthenticateResult` discriminated union. On
   *   `kind: "authenticated"` callers can use `result.authorization_code`
   *   to exchange for tokens. On `kind: "mfa_required"` callers must
   *   complete the challenge via `verifyMfaChallenge`.
   */
  public async sendAuthenticateRequest(
    authentication_type: AuthenticationOutcomeType,
    client_app_id: AppId,
    credentials: Credentials,
    code_challenge: CodeChallengeWithDetails,
    redirect_uri: string | null,
    // Optional per OIDC Core §3.1.2.1 — null when the flow carried no nonce.
    nonce: string | null,
    // Optional per RFC 6749 §3.3 — null for a plain OAuth 2.1 grant (no
    // `scope` sent, so no id_token); defaults to the platform's OpenID
    // scope set. A list of scope values / definitions is sent space-delimited.
    scope: ScopeInput | null = DEFAULT_AUTH_SCOPE,
    // Optional RFC 8707 resource indicator: grants the requested API
    // scopes of the API server it names (null / omitted: none).
    resource: string | null = null,
  ): Promise<AuthenticateResult> {
    if (this.DEBUG)
      console.log(
        "[SchemaVaultsAuthClient] Attempting to send authenticate request...",
      );
    return await sendAuthenticateRequest({
      adapter: this._adapter,
      authentication_type,
      client_app_id,
      credentials,
      code_challenge,
      app_environment: this.environment,
      invite_code_required: this._invite_code_required,
      redirect_uri,
      auth_server_url: this.auth_server_url,
      nonce,
      // A string goes as given; a list of scope values / definitions is
      // sent space-delimited.
      scope: scope === null || typeof scope === "string" ? scope : formatScope(scope),
      resource,
    });
  }

  public async verifyMfaChallenge(
    challenge_id: string,
    client_app_id: AppId,
    proof: MfaProof,
  ): Promise<AuthenticateResult> {
    return await verifyMfaChallengeFn({
      adapter: this._adapter,
      challenge_id,
      client_app_id,
      proof,
    });
  }

  public async getMfaStatus(): Promise<MfaStatusResponse> {
    return await getMfaStatusFn(this._adapter);
  }

  public async getMfaStatusForFactorType(
    factor_type: MfaFactorType,
  ): Promise<MfaFactorStatusResponse> {
    return await getMfaStatusForFactorTypeFn(this._adapter, factor_type);
  }

  public async enrollTotp(): Promise<MfaEnrollResponse> {
    return await enrollTotpFn(this._adapter);
  }

  public async confirmTotpEnrollment(
    factor_id: string,
    code: string,
  ): Promise<MfaVerifyEnrollmentResponse> {
    return await confirmTotpEnrollmentFn({
      adapter: this._adapter,
      factor_id,
      code,
    });
  }

  public async removeFactor(factor_id: string, code: string): Promise<void> {
    await removeFactorFn({
      adapter: this._adapter,
      factor_id,
      code,
    });
  }

  public async regenerateRecoveryCodes(
    factor_id: string,
    code: string,
  ): Promise<MfaVerifyEnrollmentResponse> {
    return await regenerateRecoveryCodesFn({
      adapter: this._adapter,
      factor_id,
      code,
    });
  }

  public async beginWebauthnEnrollment(): Promise<WebauthnEnrollOptionsResponse> {
    return await beginWebauthnEnrollmentFn(this._adapter);
  }

  public async confirmWebauthnEnrollment(
    factor_id: string,
    attestation: WebauthnRegistrationResponse,
    label?: string,
  ): Promise<MfaVerifyEnrollmentResponse> {
    return await confirmWebauthnEnrollmentFn({
      adapter: this._adapter,
      factor_id,
      attestation,
      label,
    });
  }

  public async listWebauthnCredentials(): Promise<WebauthnCredentialSummary[]> {
    return await listWebauthnCredentialsFn(this._adapter);
  }

  public async removeWebauthnFactor(
    factor_id: string,
    proof: MfaProof,
  ): Promise<void> {
    await removeWebauthnFactorFn({
      adapter: this._adapter,
      factor_id,
      proof,
    });
  }

  public async getWebauthnStepUpOptions(): Promise<WebauthnAuthenticationOptionsResponse> {
    return await getWebauthnStepUpOptionsFn(this._adapter);
  }

  public async getWebauthnAuthenticationOptions(
    challenge_id: string,
    client_app_id: AppId,
  ): Promise<WebauthnAuthenticationOptionsResponse> {
    return await getWebauthnAuthenticationOptionsFn({
      adapter: this._adapter,
      challenge_id,
      client_app_id,
    });
  }

  /**
   * @name currentUser
   * @description If a user is signed in to this auth client and their user data is stored locally, return it. Else, returns null.
   * @returns `UserData` | `null`
   */
  public get currentUser(): UserData | null {
    const userData: UserData | null = this.getUserData();
    return userData;
  }

  private async handleSuccessfulExchangeAuthTokensResponse(
    tokens: SuccessfullyGeneratedTokensRecord,
  ): Promise<SuccessfullyGeneratedTokensRecord> {
    return await handleSuccessfulExchangeAuthTokensResponse({
      tokens,
      storeMultipleAccessTokens: this.storeMultipleAccessTokens.bind(this),
      fetchUserData: this.fetchUserDataFromServer.bind(this),
      storeUserData: this.storeUserData.bind(this),
      triggerAuthStateChanged: this.triggerAuthStateChanged.bind(this),
      adapter: this.adapter,
      debug: this.debug,
      environment: this.environment,
      auth_server_url: this._auth_server_url,
      auth_server_app_id: this._auth_server_app_id,
    });
  }

  private _tokenExchangeQueue: Promise<unknown> = Promise.resolve();

  /**
   * Serializes operations that redeem the refresh token at the token
   * endpoint. The server rotates the refresh token on every refresh grant
   * and revokes the presented token's jti, so two exchanges racing with
   * the same refresh token would invalidate whichever lands second (the
   * loser presents an already-revoked token). Queueing ensures each
   * redemption loads the current — possibly just-rotated — refresh token
   * before it runs.
   */
  private async enqueueTokenExchange<T>(task: () => Promise<T>): Promise<T> {
    const run: Promise<T> = this._tokenExchangeQueue.then(task);
    // A failed exchange must not poison the queue for later exchanges.
    this._tokenExchangeQueue = run.catch((): void => undefined);
    return await run;
  }

  private async exchangeAuthTokens(
    refreshToken: RefreshToken | "AS_HTTP_ONLY_COOKIE",
    audience?: string | string[],
  ): Promise<SuccessfullyGeneratedTokensRecord> {
    const environment: SchemaVaultsAppEnvironment = this.environment;
    return await exchangeAuthTokens({
      refreshToken,
      audience: audience ?? this.defaultTokenAudiences,
      logout: this.logout.bind(this),
      debug: this.DEBUG,
      environment,
      handleSuccessfulExchangeAuthTokensResponse:
        this.handleSuccessfulExchangeAuthTokensResponse.bind(this),
      client_app_id: this.app_id,
      adapter: this.adapter,
      fetchUserData: this.fetchUserDataFromServer.bind(this),
      auth_server_uri: this.auth_server_uri,
      auth_server_app_id: this._auth_server_app_id,
    });
  } // exchangeAuthTokens()

  private uuid(): string {
    let id: string;
    try {
      id = this.adapter.uuid();
    } catch (e: unknown) {
      console.error(
        "Failed to generate UUID using SchemaVaultsAuthClient platform adapter: ",
        e,
      );
      throw new Error(
        "Failed to generate UUID using SchemaVaultsAuthClient platform adapter!",
      );
    }
    if (typeof id !== "string" || id.length === 0) {
      throw new TypeError("Invalid UUID generated!");
    }
    return id;
  }

  public onAuthStateChanged(
    listener: () => void,
    listener_id?: string,
  ): string {
    let id: string;
    if (!!listener_id && typeof listener_id === "string") {
      id = listener_id;
    } else {
      id = this.uuid();
    }

    if (typeof id !== "string") {
      throw new Error(
        "Failed to generate listener ID to initialize onAuthStateChanged listener with!",
      );
    }

    if (this.listeners.has(id)) {
      throw new Error(
        `An auth state listener callback already exists with ID: "${id}"`,
      );
    }
    this.listeners.set(id, {
      id,
      listener,
    });
    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] onAuthStateChanged(listener, listener_id="${id}") -> Listener created!`,
      );
    }
    return id;
  }

  public removeAuthStateChangeListener(listener_id: string): void {
    if (!this.listeners.has(listener_id))
      throw new Error(`No auth state change listener with ID "${listener_id}"`);
    const removed_successfully: boolean = this.listeners.delete(listener_id);
    if (!removed_successfully) {
      console.error(
        `[SchemaVaultsAuthClient] removeAuthStateChangeListener(listener_id="${listener_id}") -> Failed to remove listener from map-- wrong ID or does not exist?.`,
      );
      throw new Error(
        `Failed to remove auth state change listener with ID "${listener_id}"`,
      );
    }
    if (this.DEBUG) {
      console.log(
        `[SchemaVaultsAuthClient] removeAuthStateChangeListener(listener_id="${listener_id}") -> Listener removed successfully!`,
      );
    }
    return;
  }

  /**
   * @name successful_logout_redirect_uri
   * @description Where to redirect after /auth/logout effect succeeds
   * @example "Perhaps the user should be sent back to the homepage: `/`"
   */
  public get successful_logout_redirect_uri(): string | undefined {
    const redirect_uri: string | undefined =
      this._successful_logout_redirect_uri ?? undefined;
    if (this.DEBUG) {
      console.log(
        "[SchemaVaultsAuthClient] successful_logout_redirect_uri: ",
        redirect_uri,
      );
    }
    return redirect_uri;
  }

  public supports(feature_name: string): boolean {
    if (feature_name === "http-only-refresh-token") {
      return (
        typeof this.adapter.doesSupportHttpOnlyRefreshToken === "function" &&
        this.adapter.doesSupportHttpOnlyRefreshToken()
      );
    }

    return false;
  }

  public async checkIfAuthenticatedWithServer(): Promise<UserData | null> {
    const user: UserData | null = await this.withErrorReporting(
      "checkIfAuthenticatedWithServer",
      () =>
        checkIfAuthenticatedWithServer({
          adapter: this.adapter,
          auth_server_uri: this.auth_server_uri,
          client_app_id: this.app_id,
          auth_server_app_id: this._auth_server_app_id,
        }),
    );

    // Sync the server's answer into the local user-data cache so claims that
    // changed since login (roles, email_verified, ...) propagate to
    // `currentUser` and its listeners. Merged over the cached copy because
    // whoami data is claims-derived and lacks fields the login/refresh
    // responses carry (e.g. invite_code) — overwriting would thrash between
    // the two shapes. Sync failures must not fail the authentication check
    // itself.
    if (user) {
      try {
        const cached: UserData | null = this.getUserData();
        const merged: UserData =
          cached && cached.uid === user.uid ? { ...cached, ...user } : user;
        if (!isSameUserData(cached, merged)) {
          this.storeUserData(merged);
          this.triggerAuthStateChanged();
        }
      } catch (e: unknown) {
        console.error(
          "[SchemaVaultsAuthClient] Failed to sync cached user data from whoami response: ",
          e,
        );
      }
    }

    return user;
  }

  public async refreshUserData(): Promise<UserData | null> {
    return await this.withErrorReporting("refreshUserData", () =>
      this.refreshUserDataWithoutReporting(),
    );
  }

  private async refreshUserDataWithoutReporting(): Promise<UserData | null> {
    const adapter: ISchemaVaultsAuthClientAdapter = this.adapter;
    if (!adapter.hasRefreshToken()) {
      // Not logged in (in this browser context) — nothing to refresh.
      return null;
    }

    // The exchange always rotates the refresh token, so server-side route
    // guards (which read their claims from the refresh-token cookie) see
    // the updated claims too, not just this client's access tokens.
    const didExchange: boolean = await this.enqueueTokenExchange(
      async (): Promise<boolean> => {
        const supportsHttpOnlyRefreshToken: boolean =
          typeof adapter.doesSupportHttpOnlyRefreshToken === "function" &&
          adapter.doesSupportHttpOnlyRefreshToken();

        // Resolved inside the queued task so a rotation performed by a
        // queued-ahead exchange is reflected in the token loaded here.
        const refresh_token: RefreshToken | "AS_HTTP_ONLY_COOKIE" | null =
          supportsHttpOnlyRefreshToken
            ? "AS_HTTP_ONLY_COOKIE"
            : adapter.getRefreshToken();
        if (!refresh_token) {
          return false;
        }

        await this.exchangeAuthTokens(refresh_token);
        return true;
      },
    );
    if (!didExchange) {
      return null;
    }

    return this.currentUser;
  }

  public async sendAuthorizeClientApplicationRequest(
    app_id: AppId,
    state?: string | null,
    consent?: AuthorizeClientApplicationConsent,
  ): Promise<void> {
    const sendAuthorizeRequest =
      await import("@/lib/send-authorize-client-application-request").then(
        (mod) => mod.default,
      );
    return await this.withErrorReporting(
      "sendAuthorizeClientApplicationRequest",
      () =>
        sendAuthorizeRequest({
          app_id,
          adapter: this.adapter,
          state,
          ...(consent ? { consent } : {}),
        }),
    );
  }

  public async getAppConsentStatus(
    app_id: AppId,
    request: { scope?: string | null; resource?: string | null } = {},
  ): Promise<AppConsentStatus> {
    const fn = await import("@/lib/check-app-authorization").then(
      (mod) => mod.getAppConsentStatus,
    );
    return await fn({
      app_id,
      adapter: this.adapter,
      auth_server_url: this.auth_server_url,
      scope: request.scope ?? null,
      resource: request.resource ?? null,
    });
  }

  public async checkAppAuthorization(app_id: AppId): Promise<boolean> {
    const checkAppAuthorizationFn =
      await import("@/lib/check-app-authorization").then((mod) => mod.default);
    return await checkAppAuthorizationFn({
      app_id,
      adapter: this.adapter,
      auth_server_url: this.auth_server_url,
    });
  }

  /**
   * Throws an error if the current app is not authorized to perform write operations
   * on app/API management endpoints. Only the auth server's own frontend may do so.
   * This is a client-side convenience guard; the server-side route guards remain
   * authoritative regardless of the 'auth_server_app_id' this client was given.
   */
  private assertAppAndApiManagementWriteAccess(method_name: string): void {
    if (this._app_id !== this._auth_server_app_id) {
      throw new Error(
        `[SchemaVaultsAuthClient] ${method_name}() is restricted to the auth server's own app. ` +
          `Current app_id "${this._app_id}" is not authorized to perform this operation.`,
      );
    }
  }

  public async listClientApplications(
    query_type: ListAppsQueryType,
    query_params?: URLSearchParams,
    pagination?: PaginationOptions,
  ): Promise<ListAppsQueryResponse> {
    const fn = await import("@/lib/list-client-applications").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      query_type,
      query_params,
      pagination,
    });
  }

  public async createClientApplication(
    app_definition: SchemaVaultsAppCreationRequest,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("createClientApplication");
    const fn = await import("@/lib/create-client-application").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_definition,
    });
  }

  public async createClientApplicationDomain(
    app_domain_definition: SchemaVaultsAppDomainRef,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("createClientApplicationDomain");
    const fn = await import("@/lib/create-client-application-domain").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_domain_definition,
    });
  }

  public async deleteClientApplicationDomain(
    app_id: AppId,
    app_domain_ref_id: string,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("deleteClientApplicationDomain");
    const fn = await import("@/lib/delete-client-application-domain").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
      app_domain_ref_id,
    });
  }

  public async loadClientApplicationDefinition(
    app_id: AppId,
  ): Promise<SchemaVaultsApp> {
    const fn = await import("@/lib/load-client-application-definition").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_url: this.auth_server_url,
      app_id,
    });
  }

  public async listClientApplicationDomains(
    app_id: AppId,
  ): Promise<SchemaVaultsAppDomainRef[]> {
    const fn = await import("@/lib/list-client-application-domains").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async listClientApplicationCallbackUrls(
    app_id: AppId,
  ): Promise<SchemaVaultsAppCallbackUrlRef[]> {
    const fn = await import(
      "@/lib/list-client-application-callback-urls"
    ).then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async createClientApplicationCallbackUrl(
    app_callback_url_definition: SchemaVaultsAppCallbackUrlRef,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess(
      "createClientApplicationCallbackUrl",
    );
    const fn = await import(
      "@/lib/create-client-application-callback-url"
    ).then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_callback_url_definition,
    });
  }

  public async deleteClientApplicationCallbackUrl(
    app_id: AppId,
    app_callback_url_ref_id: string,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess(
      "deleteClientApplicationCallbackUrl",
    );
    const fn = await import(
      "@/lib/delete-client-application-callback-url"
    ).then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
      app_callback_url_ref_id,
    });
  }

  public async getClientApplicationSecretMetadata(
    app_id: AppId,
  ): Promise<ClientApplicationSecretMetadata> {
    const fn = await import("@/lib/client-application-secret").then(
      (m) => m.getClientApplicationSecretMetadata,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async generateClientApplicationSecret(
    app_id: AppId,
  ): Promise<GeneratedClientApplicationSecret> {
    this.assertAppAndApiManagementWriteAccess(
      "generateClientApplicationSecret",
    );
    const fn = await import("@/lib/client-application-secret").then(
      (m) => m.generateClientApplicationSecret,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async rotateClientApplicationSecret(
    app_id: AppId,
  ): Promise<GeneratedClientApplicationSecret> {
    this.assertAppAndApiManagementWriteAccess("rotateClientApplicationSecret");
    const fn = await import("@/lib/client-application-secret").then(
      (m) => m.rotateClientApplicationSecret,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async deleteClientApplicationSecret(app_id: AppId): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("deleteClientApplicationSecret");
    const fn = await import("@/lib/client-application-secret").then(
      (m) => m.deleteClientApplicationSecret,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async getClientApplicationServiceAccount(
    app_id: AppId,
  ): Promise<ClientApplicationServiceAccountStatus> {
    const fn = await import("@/lib/client-application-service-account").then(
      (m) => m.getClientApplicationServiceAccount,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async createClientApplicationServiceAccount(
    app_id: AppId,
  ): Promise<CreatedClientApplicationServiceAccount> {
    this.assertAppAndApiManagementWriteAccess(
      "createClientApplicationServiceAccount",
    );
    const fn = await import("@/lib/client-application-service-account").then(
      (m) => m.createClientApplicationServiceAccount,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async deleteClientApplicationServiceAccount(
    app_id: AppId,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess(
      "deleteClientApplicationServiceAccount",
    );
    const fn = await import("@/lib/client-application-service-account").then(
      (m) => m.deleteClientApplicationServiceAccount,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async setClientApplicationServiceAccountOrganizationMembership(
    app_id: AppId,
    role: ServiceAccountOrganizationMembershipRole = "member",
  ): Promise<UpdatedClientApplicationServiceAccountOrganizationMembership> {
    this.assertAppAndApiManagementWriteAccess(
      "setClientApplicationServiceAccountOrganizationMembership",
    );
    const fn = await import("@/lib/client-application-service-account").then(
      (m) => m.setClientApplicationServiceAccountOrganizationMembership,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
      role,
    });
  }

  public async deleteClientApplicationServiceAccountOrganizationMembership(
    app_id: AppId,
  ): Promise<UpdatedClientApplicationServiceAccountOrganizationMembership> {
    this.assertAppAndApiManagementWriteAccess(
      "deleteClientApplicationServiceAccountOrganizationMembership",
    );
    const fn = await import("@/lib/client-application-service-account").then(
      (m) => m.deleteClientApplicationServiceAccountOrganizationMembership,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async listApiServers(
    query_type: ListApiServersQueryType,
    query_params?: URLSearchParams,
    pagination?: PaginationOptions,
  ): Promise<ListApiServersQueryResponse> {
    const fn = await import("@/lib/list-api-servers").then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      query_type,
      query_params,
      pagination,
    });
  }

  public async createApiServer(
    api_server_definition: SchemaVaultsApiServerCreationRequest,
  ): Promise<CreatedApiServer> {
    this.assertAppAndApiManagementWriteAccess("createApiServer");
    const fn = await import("@/lib/create-api-server").then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_definition,
    });
  }

  public async createApiServerDomain(
    api_server_domain_definition: SchemaVaultsApiServerDomainRef,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("createApiServerDomain");
    const fn = await import("@/lib/create-api-server-domain").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_domain_definition,
    });
  }

  public async deleteApiServerDomain(
    api_server_id: ApiServerId,
    api_server_domain_ref_id: string,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("deleteApiServerDomain");
    const fn = await import("@/lib/delete-api-server-domain").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      api_server_domain_ref_id,
    });
  }

  public async listApiServerDomains(
    api_server_id: ApiServerId,
  ): Promise<SchemaVaultsApiServerDomainRef[]> {
    const fn = await import("@/lib/list-api-server-domains").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
    });
  }

  public async listApiServerDomainVerifications(
    api_server_id: ApiServerId,
  ): Promise<ApiServerDomainVerification[]> {
    const fn = await import("@/lib/api-server-domain-verification").then(
      (m) => m.listApiServerDomainVerifications,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
    });
  }

  public async verifyApiServerDomain(
    api_server_id: ApiServerId,
    api_server_domain_ref_id: string,
    method?: ApiServerDomainVerificationMethod,
  ): Promise<ApiServerDomainVerificationAttempt> {
    this.assertAppAndApiManagementWriteAccess("verifyApiServerDomain");
    const fn = await import("@/lib/api-server-domain-verification").then(
      (m) => m.verifyApiServerDomain,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      api_server_domain_ref_id,
      ...(method ? { method } : {}),
    });
  }

  public async loadApiServerDefinition(
    api_server_id: ApiServerId,
  ): Promise<SchemaVaultsApiServerDefinition> {
    const fn = await import("@/lib/load-api-server-definition").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_url: this.auth_server_url,
      api_server_id,
    });
  }

  public async updateApiServerDynamicClientPolicy(
    api_server_id: ApiServerId,
    update: ApiServerDynamicClientPolicyUpdate,
  ): Promise<SchemaVaultsApiServerDefinition> {
    this.assertAppAndApiManagementWriteAccess(
      "updateApiServerDynamicClientPolicy",
    );
    const fn = await import(
      "@/lib/update-api-server-dynamic-client-policy"
    ).then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      update,
    });
  }

  public async listApiServerScopes(
    api_server_id: ApiServerId,
  ): Promise<ApiServerScope[]> {
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.listApiServerScopes,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
    });
  }

  public async createApiServerScope(
    api_server_id: ApiServerId,
    scope: CreateApiServerScopeRequest,
  ): Promise<ApiServerScope> {
    this.assertAppAndApiManagementWriteAccess("createApiServerScope");
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.createApiServerScope,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      scope,
    });
  }

  public async updateApiServerScope(
    api_server_id: ApiServerId,
    api_server_scope_id: string,
    update: UpdateApiServerScopeRequest,
  ): Promise<ApiServerScope> {
    this.assertAppAndApiManagementWriteAccess("updateApiServerScope");
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.updateApiServerScope,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      api_server_scope_id,
      update,
    });
  }

  public async deleteApiServerScope(
    api_server_id: ApiServerId,
    api_server_scope_id: string,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("deleteApiServerScope");
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.deleteApiServerScope,
    );
    await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      api_server_scope_id,
    });
  }

  public async syncApiServerScopes(
    api_server_id: ApiServerId,
    manifest: ApiScopeManifestInput,
    options: { dry_run?: boolean } = {},
  ): Promise<ApiServerScopeSyncResult> {
    if (!options.dry_run) {
      this.assertAppAndApiManagementWriteAccess("syncApiServerScopes");
    }
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.syncApiServerScopes,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      manifest,
      dry_run: options.dry_run === true,
    });
  }

  public async getAppApiScopePolicy(
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ): Promise<AppApiScopePolicy> {
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.getAppApiScopePolicy,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      client_app_id,
    });
  }

  public async updateAppApiScopePolicy(
    api_server_id: ApiServerId,
    client_app_id: AppId,
    update: UpdateAppApiScopePolicyRequest,
  ): Promise<AppApiScopePolicy> {
    this.assertAppAndApiManagementWriteAccess("updateAppApiScopePolicy");
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.updateAppApiScopePolicy,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      client_app_id,
      update,
    });
  }

  public async getAppApiConnectionFirstParty(
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ): Promise<boolean> {
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.getAppApiConnectionFirstParty,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      client_app_id,
    });
  }

  public async setAppApiConnectionFirstParty(
    api_server_id: ApiServerId,
    client_app_id: AppId,
    first_party: boolean,
  ): Promise<boolean> {
    this.assertAppAndApiManagementWriteAccess("setAppApiConnectionFirstParty");
    const fn = await import("@/lib/api-server-scopes").then(
      (m) => m.setAppApiConnectionFirstParty,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      client_app_id,
      first_party,
    });
  }

  public async setApiServerOrganizationMembershipVisibility(
    api_server_id: ApiServerId,
    organization_membership_visibility: OrganizationMembershipVisibility,
  ): Promise<SchemaVaultsApiServerDefinition> {
    this.assertAppAndApiManagementWriteAccess(
      "setApiServerOrganizationMembershipVisibility",
    );
    const fn = await import(
      "@/lib/set-api-server-organization-membership-visibility"
    ).then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      organization_membership_visibility,
    });
  }

  public async setApiServerDelegatedTokenPolicy(
    api_server_id: ApiServerId,
    accept_delegated_tokens: boolean,
  ): Promise<SchemaVaultsApiServerDefinition> {
    this.assertAppAndApiManagementWriteAccess("setApiServerDelegatedTokenPolicy");
    const fn = await import("@/lib/set-api-server-delegated-token-policy").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      accept_delegated_tokens,
    });
  }

  public async getClientApplicationDeviceAuthorization(
    app_id: AppId,
  ): Promise<ClientApplicationDeviceAuthorizationPolicy> {
    const fn = await import("@/lib/client-application-device-authorization").then(
      (m) => m.getClientApplicationDeviceAuthorization,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async setClientApplicationDeviceAuthorization(
    app_id: AppId,
    enabled: boolean,
  ): Promise<ClientApplicationDeviceAuthorizationPolicy> {
    this.assertAppAndApiManagementWriteAccess(
      "setClientApplicationDeviceAuthorization",
    );
    const fn = await import("@/lib/client-application-device-authorization").then(
      (m) => m.setClientApplicationDeviceAuthorization,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
      enabled,
    });
  }

  public async registerDynamicClient(
    metadata: DynamicClientRegistrationRequest,
  ): Promise<DynamicClientRegistrationResponse> {
    const fn = await import("@/lib/register-dynamic-client").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      metadata,
    });
  }

  public async deleteClientApplication(app_id: AppId): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("deleteClientApplication");
    const fn = await import("@/lib/delete-client-application").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      app_id,
    });
  }

  public async deleteApiServer(api_server_id: ApiServerId): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("deleteApiServer");
    const fn = await import("@/lib/delete-api-server").then((m) => m.default);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
    });
  }

  public async connectAppToApiServer(
    api_server_id: ApiServerId,
    client_app_id: AppId,
    options?: ConnectAppToApiServerOptions,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("connectAppToApiServer");
    const fn = await import("@/lib/connect-app-to-api-server").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      client_app_id,
      first_party: options?.first_party,
    });
  }

  public async disconnectAppFromApiServer(
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ): Promise<void> {
    this.assertAppAndApiManagementWriteAccess("disconnectAppFromApiServer");
    const fn = await import("@/lib/disconnect-app-from-api-server").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      client_app_id,
    });
  }

  public async listMyOrganizationMemberships(): Promise<
    readonly OrganizationMembershipRoleDetails[]
  > {
    const fn = await import("@/lib/list-my-organization-memberships").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      is_auth_server: this.isClientForAuthServer,
      debug: this.debug,
    });
  }

  public async listMyConnectedApps(): Promise<ConnectedApp[]> {
    const fn = await import("@/lib/connected-apps").then((m) => m.listMyConnectedApps);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      is_auth_server: this.isClientForAuthServer,
    });
  }

  public async revokeMyAppScopeConsent(
    app_id: AppId,
    api_server_scope_id: string,
  ): Promise<RevokeMyAppScopeConsentResult> {
    const fn = await import("@/lib/connected-apps").then((m) => m.revokeMyAppScopeConsent);
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      is_auth_server: this.isClientForAuthServer,
      app_id,
      api_server_scope_id,
    });
  }

  public async revokeClientApplicationAuthorization(
    app_id: AppId,
  ): Promise<RevokeClientApplicationAuthorizationResult> {
    const fn = await import("@/lib/connected-apps").then(
      (m) => m.revokeClientApplicationAuthorization,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      is_auth_server: this.isClientForAuthServer,
      app_id,
    });
  }

  public async checkAppToApiPermission(
    api_server_id: ApiServerId,
    client_app_id: AppId,
  ): Promise<boolean> {
    const fn = await import("@/lib/check-app-to-api-permission").then(
      (m) => m.default,
    );
    return await fn({
      adapter: this.adapter,
      auth_server_uri: this.auth_server_uri,
      api_server_id,
      client_app_id,
    });
  }
}
