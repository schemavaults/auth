import "server-only";
import { appIdSchema } from "@schemavaults/app-definitions";
import {
  oidcNonceSchema,
  oidcScopeSchema,
  resourceIndicatorSchema,
} from "@schemavaults/auth-common";
import { codeChallengeSchema } from "@schemavaults/auth-common/pkce/code_challenge.js";
import { isPkceChallengeExpired } from "@schemavaults/auth-common/pkce/is_pkce_challenge_expired.js";
import { requireAuth, z, withOpenApi } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import captureServerException from "@/lib/captureServerException";
import { crossSiteSessionRequestRefusal } from "@/lib/csrf";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { ErrorResponse, sessionErrorResponses, ValidationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import {
  generateAuthorizationCode,
  type AuthorizationCodeGrantContext,
} from "@/lib/auth-db/users/generate-authorization-code";
import getAuthServerAppId from "@/lib/config/auth-server-app-id";
import isRedirectUriRegisteredForClientApp from "@/lib/oauth2/validate-redirect-uri";
import { UserRegistry } from "@/lib/auth-db";
import {
  EMAIL_VERIFICATION_REQUIRED_MESSAGE,
  isEmailVerificationRequiredForClientApp,
} from "@/lib/email-verification/third-party-app-gate";
import { resolveAuthorizationCodeGrant } from "@/lib/oauth2/api-scopes";

const ROUTE = "/api/auth/session/generate-authorization-code";

export const GenerateAuthorizationCodeRequest = z
  .object({
    client_app_id: withOpenApi(appIdSchema, {
      description: "Client application the authorization code is issued for",
      example: "my-web-app",
    }),
    code_challenge: withOpenApi(codeChallengeSchema, {
      description: "PKCE `S256` code challenge (RFC 7636) the authorization code is bound to",
    }),
    code_challenge_method: z.literal("S256"),
    challenge_time: z.number().nonnegative().openapi({
      description: "Unix epoch milliseconds when the PKCE verifier was created; expired challenges are refused",
    }),
    redirect_uri: z.url().nullable().optional().openapi({
      description:
        "OAuth2 `redirect_uri` bound to the authorization code. Required for third-party client apps and must be registered for the app; omitted (or null) only when the auth server itself is the requesting app.",
    }),
    nonce: oidcNonceSchema.nullable().optional().openapi({
      description: "OIDC login nonce (OIDC Core §3.1.2.1), echoed in the id_token at redemption. Optional.",
    }),
    scope: oidcScopeSchema.optional().openapi({
      description:
        "Requested scopes, space delimited (RFC 6749 §3.3). The server re-derives the granted subset; absent, or naming no supported scope, is a plain OAuth 2.1 grant without an id_token.",
      example: "openid profile email",
    }),
    resource: resourceIndicatorSchema.optional().openapi({
      description:
        "RFC 8707 resource indicator of the authorization request: an API server id, or the URL of one of its registered domains. When it names an API server this client app may use, the requested `scope` values that API server defines (its API scopes) are granted too, bound to it. Otherwise it is ignored.",
      example: "https://api.example.com/mcp",
    }),
  })
  .strict()
  .openapi("GenerateAuthorizationCodeRequest", { description: "Unknown keys are rejected." });

export const GenerateAuthorizationCodeResponse = z
  .object({
    success: z.literal(true),
    authorization_code: z.string().openapi({ description: "Redeem at `POST /api/oidc/token` with the PKCE verifier" }),
  })
  .openapi("GenerateAuthorizationCodeResponse");

export const AuthorizationCodeRefusal = z
  .object({
    success: z.literal(false),
    message: z.string(),
    error_id: z
      .enum(["pkce_challenge_expired", "invalid_redirect_uri", "email_verification_required"])
      .optional(),
  })
  .openapi("AuthorizationCodeRefusal", {
    description:
      "`error_id` identifies the refusal: an expired PKCE challenge, a missing / unregistered `redirect_uri`, or (403) a third-party app asking for a code while the account's e-mail address is not verified yet.",
  });

export const generateAuthorizationCodeOperation = defineOperation({
  method: "post",
  path: ROUTE,
  summary: "Issue an authorization code for the current session",
  description:
    "Mints a PKCE authorization code for `client_app_id` on behalf of the signed-in user without re-entering credentials (the OAuth2 authorize bridge and the consent screen use it once the user has authorized the app). The code is bound to the code challenge, the `redirect_uri`, the granted scopes (with the API scopes of the API server named by `resource`) and the nonce exactly as a fresh login would bind them. Like a fresh login, a code for a third-party app is refused (403, `error_id: email_verification_required`) while the account's e-mail address is not verified and the `require_email_verification_for_third_party_apps` server setting is on. CSRF protection: the body must be labelled `application/json` (415), and browser requests from another origin (`Origin` / `Sec-Fetch-Site`), a sibling subdomain included, are refused (403 `cross_site_request`) before a code is minted, since the `SameSite` session cookie is sent from every subdomain of the site.",
  tags: [API_TAGS.authentication],
  auth: requireAuth({ schemes: sessionSchemes }),
  request: {
    body: {
      schema: GenerateAuthorizationCodeRequest,
      description:
        "Must be labelled `application/json` (no `text/plain` fallback: an HTML form must not be able to send it).",
    },
  },
  responses: {
    200: { description: "The authorization code", schema: GenerateAuthorizationCodeResponse },
    400: {
      description:
        "The body failed validation, the PKCE challenge expired, or the `redirect_uri` is missing / not registered for the app",
      schema: z.union([ValidationErrorResponse, AuthorizationCodeRefusal]),
    },
    401: sessionErrorResponses[401],
    403: {
      description:
        "The account is disabled, the account's e-mail address must be verified before a code can be minted for this third-party app (`error_id: email_verification_required`), or the request came from another origin (`error: cross_site_request`)",
      schema: z.union([ErrorResponse, AuthorizationCodeRefusal]),
    },
    415: {
      description: "The body is not labelled `application/json` (CSRF protection)",
      schema: ErrorResponse,
    },
    500: { description: "Failed to generate the authorization code", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    // CSRF: a page on another origin (a sibling subdomain too) must not be
    // able to mint a code (or the implicit consent it records) with the
    // user's session cookie.
    const crossSite = crossSiteSessionRequestRefusal(ctx.request);
    if (crossSite) return ctx.json(403, crossSite);

    const user = ctx.auth.user;
    const { dbh, environment } = ctx.context;
    const body = ctx.body;

    if (environment === "development") {
      console.log("[/api/auth/session/generate-authorization-code] POST request received");
    }

    if (isPkceChallengeExpired(body.challenge_time)) {
      return ctx.json(400, {
        success: false,
        message: "PKCE challenge has expired",
        error_id: "pkce_challenge_expired",
      });
    }

    // OAuth2 redirect_uri allowlist check. Refuse to mint a code if a
    // redirect_uri was supplied that is not registered for the
    // requesting client app. The auth server's own /account flow
    // legitimately has no redirect_uri to bind, so null is accepted
    // only for the hardcoded auth-server app_id.
    const presentedRedirectUri: string | null = body.redirect_uri ?? null;
    if (presentedRedirectUri !== null) {
      const allowed = await isRedirectUriRegisteredForClientApp({
        redirect_uri: presentedRedirectUri,
        client_app_id: body.client_app_id,
        environment,
        dbh,
      });
      if (!allowed) {
        return ctx.json(400, {
          success: false,
          message: "redirect_uri is not registered for this client_app_id",
          error_id: "invalid_redirect_uri",
        });
      }
    } else if (body.client_app_id !== getAuthServerAppId()) {
      return ctx.json(400, {
        success: false,
        message: "redirect_uri is required for this client_app_id",
        error_id: "invalid_redirect_uri",
      });
    }

    // E-mail verification gate: the same rule a fresh login applies. Read
    // the row (not the token's claims, which may predate the verification)
    // so a user who just verified in another tab is let through.
    try {
      const userRow = await new UserRegistry(dbh.db, environment === "development").getUserByUID(user.uid);
      if (!userRow) {
        throw new Error(`User '${user.uid}' of the session no longer exists`);
      }
      const emailVerificationRequired = await isEmailVerificationRequiredForClientApp({
        db: dbh.db,
        redis: ctx.context.redis.client,
        client_app_id: body.client_app_id,
        email_verified: userRow.email_verified === true,
      });
      if (emailVerificationRequired) {
        return ctx.json(403, {
          success: false,
          message: EMAIL_VERIFICATION_REQUIRED_MESSAGE,
          error_id: "email_verification_required",
        });
      }
    } catch (e: unknown) {
      console.error("[generate-authorization-code] Failed to check email verification requirements:", e);
      await captureServerException(dbh.db, e, {
        op_name: "POST_generate_authorization_code.checkEmailVerification",
        route: ROUTE,
        uid: user.uid,
        context: { client_app_id: body.client_app_id },
      });
      return ctx.json(500, { success: false, message: "Failed to check email verification requirements" });
    }

    try {
      // Granted scopes are re-derived server-side (never trusted
      // verbatim): the supported OIDC scopes plus the API scopes of the
      // API server `resource` names; null when nothing was granted (plain
      // OAuth 2.1 grant).
      const { grant: grant_context }: { grant: AuthorizationCodeGrantContext } =
        await resolveAuthorizationCodeGrant({
          dbh,
          client_app_id: body.client_app_id,
          uid: user.uid,
          nonce: body.nonce ?? null,
          scope: body.scope ?? null,
          resource: body.resource ?? null,
          environment,
          debug: environment === "development",
        });
      const authorization_code = await generateAuthorizationCode(
        dbh.db,
        user.uid,
        body.client_app_id,
        body.code_challenge,
        body.code_challenge_method,
        body.challenge_time,
        presentedRedirectUri,
        environment === "development",
        grant_context,
      );
      return ctx.json(200, { success: true, authorization_code });
    } catch (e: unknown) {
      console.error("[generate-authorization-code] Failed to generate authorization code:", e);
      await captureServerException(dbh.db, e, {
        op_name: "POST_generate_authorization_code.generateAuthorizationCode",
        route: ROUTE,
        uid: user.uid,
        context: { client_app_id: body.client_app_id },
      });
      return ctx.json(500, { success: false, message: "Failed to generate authorization code" });
    }
  },
});
