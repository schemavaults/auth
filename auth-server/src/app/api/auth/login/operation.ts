import "server-only";
import { toNextRequest } from "@/lib/api/next-request";
import { NextRequest, NextResponse } from "next/server";
import { normalizedEmailSchema, type AuthenticateResult } from "@schemavaults/auth-common";
import { publicAccess, z } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import captureServerException from "@/lib/captureServerException";
import { refuseCrossSiteCredentialPost } from "@/lib/csrf";
import {
  AuthenticateBadRequest,
  AuthenticateFailureResult,
  AuthenticateSuccessResult,
  authRateLimitedResponse,
  LoginRequest,
} from "@/lib/api/domain-schemas/authentication";
import { ErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import {
  checkRateLimit,
  checkRateLimitCounts,
  extractClientIp,
  incrementRateLimitCounters,
  ipRequiredResponse,
  LOGIN_RATE_LIMIT,
  loginLockoutChecks,
  rateLimitResponse,
  type RateLimitCheck,
} from "@/lib/rate-limit";
import { withServerTrace } from "@/lib/withServerTrace";
import handleLogin from "./handle_login";

const ROUTE = "/api/auth/login";

const rateLimitEmailSchema = z
  .object({
    credentials: z.object({ email: z.string() }).passthrough(),
  })
  .passthrough();

/**
 * The address a login attempt is counted under: the body's e-mail address
 * normalized exactly as `handleLogin` reads it (trimmed, lowercased), so
 * spellings of one account (`" Jane@Example.com"`) share its budgets. Null
 * when there is none to count: such a body fails validation (400) before
 * any password is checked.
 */
function loginRateLimitEmail(body: unknown): string | null {
  const raw = rateLimitEmailSchema.safeParse(body);
  if (!raw.success) return null;
  const email = normalizedEmailSchema.safeParse(raw.data.credentials.email);
  return email.success ? email.data : null;
}

export const login = defineOperation({
  method: "post",
  path: ROUTE,
  summary: "Log in with email and password",
  description:
    "Verifies the credentials and starts a PKCE authorization-code grant for `client_app_id`: on success the authorization code is bound to the code challenge, the `redirect_uri`, the granted scopes and the nonce, and the auth server's HTTP-only session cookie is set. Accounts with a verified second factor get an `mfa_required` challenge instead (complete it at `POST /api/auth/mfa/verify`). A third-party `client_app_id` gets `email_verification_required` (session cookie set, no code) while the account's e-mail address is unverified and the `require_email_verification_for_third_party_apps` server setting is on. Wrong credentials and unknown accounts answer the same 401. Rate limited (429): 5 attempts per IP + e-mail address per 15 minutes, and failed attempts lock out the IP + address pair (10 per 30 minutes), the address from every IP (30 per hour) and the IP across every address (100 per hour). A completed password reset ends the address's lockouts. Login CSRF protection: the body must be labelled `application/json` (415), and browser requests from another origin (`Origin` or `Sec-Fetch-Site`) are refused (403), so no other site can sign a browser in.",
  tags: [API_TAGS.authentication],
  auth: publicAccess(
    "Credentials travel in the body. An existing auth server session cookie is only used to refuse signing in as a different user.",
  ),
  request: {
    body: {
      schema: LoginRequest,
      contentType: "application/json",
      documentOnly: true,
      description: "The body is parsed by the handler itself so its error format stays stable.",
    },
  },
  responses: {
    200: {
      description:
        "Authenticated (authorization code issued), an MFA challenge was created, or the third-party hand-off is parked until the e-mail address is verified",
      schema: AuthenticateSuccessResult,
    },
    400: {
      description:
        "Invalid JSON, a body that fails schema validation (raw zod issues), a missing or unregistered `redirect_uri`, or the client IP could not be determined",
      schema: AuthenticateBadRequest,
    },
    401: {
      description: "Invalid email or password (constant body, so accounts cannot be enumerated)",
      schema: AuthenticateFailureResult,
    },
    403: {
      description:
        "The account is disabled, the browser already holds another user's session, or the request came from another origin (`Origin` / `Sec-Fetch-Site`)",
      schema: AuthenticateFailureResult,
    },
    415: {
      description:
        "The body is not labelled `application/json` (refused before it is read: login CSRF protection)",
      schema: AuthenticateFailureResult,
    },
    ...authRateLimitedResponse,
    500: {
      description: "Failed to verify the credentials or to issue the authorization code",
      schema: z.union([AuthenticateFailureResult, ErrorResponse]),
    },
  },
  handler: async (ctx) => {
    const { environment } = ctx.context;
    const req: NextRequest =
      ctx.request instanceof NextRequest ? ctx.request : toNextRequest(ctx.request);

    // Login CSRF: refuse form posts and other origins before anything else.
    const refused = refuseCrossSiteCredentialPost(req);
    if (refused) return refused;

    // Ensure body is valid JSON
    let body_json: unknown;
    try {
      body_json = await req.json();
    } catch (e: unknown) {
      if (environment === "development") {
        console.error(e);
      }
      return NextResponse.json(
        {
          kind: "failure",
          success: false,
          message: "Invalid body JSON",
        } satisfies AuthenticateResult,
        { status: 400 },
      );
    }

    const ip = extractClientIp(req);
    if (!ip) {
      return ipRequiredResponse();
    }

    const email: string | null = loginRateLimitEmail(body_json);
    const lockouts: RateLimitCheck[] = email ? loginLockoutChecks({ ip, email }) : [];

    if (email) {
      const redis = ctx.context.redis.client;

      const lockout = await checkRateLimitCounts(redis, lockouts);
      if (lockout) {
        return rateLimitResponse(lockout);
      }

      const windowCheck = await checkRateLimit(redis, LOGIN_RATE_LIMIT, { ip, email });
      if (!windowCheck.allowed) {
        return rateLimitResponse(windowCheck);
      }
    }

    try {
      const response = await withServerTrace({
        op_name: "POST /api/auth/login",
        op_category: "subroutine",
        event_id: crypto.randomUUID(),
        callback: async () => await handleLogin({ body: body_json, req }),
      });

      // Both the "no such user" and "wrong password" branches in handleLogin
      // return 401 with a constant body, so a single 401 check covers both
      // negative cases for the lockout-counter increments.
      if (response.status === 401) {
        await incrementRateLimitCounters(ctx.context.redis.client, lockouts);
      }

      return response;
    } catch (e: unknown) {
      console.error("Internal server error attempting to handle /api/auth/login request", e);
      await captureServerException(ctx.context.db, e, { op_name: "POST_login_handler", route: ROUTE });
      return NextResponse.json(
        {
          kind: "failure",
          success: false,
          message: "Internal server error",
        } satisfies AuthenticateResult,
        { status: 500 },
      );
    }
  },
});
