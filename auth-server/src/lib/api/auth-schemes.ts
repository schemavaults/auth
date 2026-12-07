import {
  AccessTokenCookieName,
  RefreshTokenCookieName,
} from "@schemavaults/auth-common";
import {
  defineAuthScheme,
  schemaVaultsAccessTokenBearerScheme,
  schemaVaultsAccessTokenCookieScheme,
  schemaVaultsRefreshTokenCookieScheme,
  type AuthSchemeDefinition,
} from "@schemavaults/openapi-operations";

/**
 * The credentials the auth server's own API accepts. The real cookie names
 * depend on the deployment's auth server app id (white-label deployments
 * change it), which is only known from the environment at request time, so
 * the documented names use a placeholder and the resolvers in
 * ./auth-resolvers compute the real ones.
 */
const AUTH_SERVER_APP_ID_PLACEHOLDER = "<auth_server_app_id>";

/**
 * Session CSRF protection of every cookie scheme (`mayAuthenticateWithCookie()`
 * in ./auth-resolvers), documented on each of them.
 */
const CROSS_SITE_COOKIE_NOTE =
  " Not accepted on a state-changing request (any method but GET, HEAD and OPTIONS) that a browser marks as coming from another origin, a sibling subdomain included (`Origin` / `Sec-Fetch-Site`): 403 `cross_site_request`, unless an `Authorization` header carries the credential instead.";

/** Appends {@link CROSS_SITE_COOKIE_NOTE} to a cookie scheme's descriptions. */
function withCrossSiteCookieNote<const TName extends string>(
  scheme: AuthSchemeDefinition<TName, "user">,
): AuthSchemeDefinition<TName, "user"> {
  return defineAuthScheme({
    ...scheme,
    description: `${scheme.description ?? ""}${CROSS_SITE_COOKIE_NOTE}`.trim(),
    securityScheme: {
      ...scheme.securityScheme,
      description: `${scheme.securityScheme.description ?? ""}${CROSS_SITE_COOKIE_NOTE}`.trim(),
    },
  });
}

/** The HTTP-only refresh token cookie set by login: the browser session. */
export const sessionCookieScheme: AuthSchemeDefinition<"schemavaults-refresh-token-cookie", "user"> =
  withCrossSiteCookieNote(
    schemaVaultsRefreshTokenCookieScheme(RefreshTokenCookieName(AUTH_SERVER_APP_ID_PLACEHOLDER)),
  );

/** The auth server's own first-party access token cookie (`{ token, exp }` JSON). */
export const accessTokenCookieScheme: AuthSchemeDefinition<"schemavaults-access-token-cookie", "user"> =
  withCrossSiteCookieNote(
    schemaVaultsAccessTokenCookieScheme(AccessTokenCookieName(AUTH_SERVER_APP_ID_PLACEHOLDER)),
  );

/** `Authorization: Bearer <access token>` minted for the auth server audience. */
export const accessTokenBearerScheme = schemaVaultsAccessTokenBearerScheme;

/**
 * The per-client-app refresh token cookie (`refresh_token_<client_app_id>`)
 * issued during an OAuth2 grant. Only `GET /api/auth/whoami/{client_app_id}`
 * accepts it: SDK clients may hold it without an auth server session.
 */
export const clientAppSessionCookieScheme = withCrossSiteCookieNote(defineAuthScheme({
  name: "schemavaults-client-app-refresh-token-cookie",
  principal: "user",
  title: "Client app session (refresh token cookie)",
  description:
    "The HTTP-only refresh token cookie `refresh_token_<client_app_id>` issued to a client application during the OAuth2 grant; `client_app_id` is the path parameter of the operation.",
  securityScheme: {
    type: "apiKey",
    in: "cookie",
    name: RefreshTokenCookieName("<client_app_id>"),
    description: "Client application refresh token cookie.",
  },
}));

/**
 * The same per-client-app refresh token presented as
 * `Authorization: Bearer <refresh token>` instead of the cookie. SDK
 * clients that hold the refresh token outside an HTTP-only cookie (inline
 * delivery — any app but the auth server's own) send it this way on their
 * `whoami` call. It is decoded as a refresh token (never an access token)
 * and accepted only when it was issued to the `client_app_id` in the path,
 * so it unlocks nothing an access token would: every other session-guarded
 * operation accepts only `accessTokenBearerScheme` for the Authorization
 * header, which rejects a refresh token outright.
 */
export const clientAppRefreshTokenBearerScheme = defineAuthScheme({
  name: "schemavaults-client-app-refresh-token-bearer",
  principal: "user",
  title: "Client app session (refresh token bearer)",
  description:
    "The client application's refresh token presented as `Authorization: Bearer <refresh token>` (for SDK clients that hold it outside an HTTP-only cookie). Accepted only by `GET /api/auth/whoami/{client_app_id}`, and only when the token was issued to that `client_app_id`.",
  securityScheme: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description:
      "Client application refresh token as a bearer credential (whoami only).",
  },
  challenge: 'Bearer realm="schemavaults-client-app-session"',
});

/**
 * A JWKS access assertion: a short-lived JWT signed by an API server's JWKS
 * access private key (see `POST /api/apis/{api_server_id}/jwks-access-key`),
 * presented as a bearer token by resource servers calling the auth server
 * on their own behalf.
 */
export const jwksAccessAssertionScheme = defineAuthScheme({
  name: "schemavaults-jwks-access-assertion",
  title: "JWKS access assertion (Bearer)",
  description:
    "A single-use JWT signed with the API server's JWKS access private key (`createJwksAccessProofToken()` from `@schemavaults/jwt`), sent as `Authorization: Bearer <assertion>`. Identifies the calling API server, not a user.",
  securityScheme: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description: "JWKS access assertion signed by the API server's JWKS access key.",
  },
  challenge: 'Bearer realm="schemavaults-jwks-access"',
});

/**
 * The deployment's cron secret (`CRON_SECRET`) presented by a scheduler as
 * `Authorization: Bearer <CRON_SECRET>`: Vercel crons send it automatically,
 * the `deploy/` stack's host crontab sends it with curl. Identifies the
 * scheduled job, not a user, so only scheduled-job operations list it, and
 * they list nothing else (an administrator triggers the job through its own
 * admin-guarded operation instead). Refused outright while `CRON_SECRET` is
 * unset.
 */
export const cronSecretScheme = defineAuthScheme({
  name: "schemavaults-cron-secret",
  title: "Cron secret (Bearer)",
  description:
    "The deployment's `CRON_SECRET`, sent as `Authorization: Bearer <CRON_SECRET>` by the scheduler (Vercel crons send it automatically; see `deploy/README.md` for a host crontab). Identifies the scheduled job, not a user. Refused while `CRON_SECRET` is unset.",
  securityScheme: {
    type: "http",
    scheme: "bearer",
    description: "The deployment's cron secret.",
  },
  challenge: 'Bearer realm="schemavaults-cron"',
});

/**
 * The credentials every session-guarded operation accepts, in the order
 * they are tried: the browser session first, then the access token cookie,
 * then a bearer access token. All three are `principal: "user"` schemes,
 * so `ctx.auth.user` is a `UserData` (never null) in their handlers.
 */
export const sessionSchemes = [
  sessionCookieScheme,
  accessTokenCookieScheme,
  accessTokenBearerScheme,
] as const;
