// cors-for-client-app.ts
// utilities for allowing a client app to access a POST endpoint on the auth-server

import "server-only";

import { type NextRequest, NextResponse } from "next/server";
import {
  type AppId,
  appIdSchema,
  getAppEnvironment,
  isDynamicallyRegisteredClient,
  type SchemaVaultsApp,
  type SchemaVaultsAppCallbackUrlRef,
  type SchemaVaultsAppDomainRef,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import { isOriginInAllowedList } from "@schemavaults/auth-common";
import type { ServerlessDatabase } from "@/lib/auth-db";
import { getApp, SchemaVaultsAppRegistry } from "@/lib/auth-db/apps";

/**
 * Extract the Origin header from a request
 */
export function getOriginFromRequest(req: NextRequest): string | null {
  return req.headers.get("Origin");
}

/**
 * Origins (scheme + host + port) of an app's registered http(s) callback
 * URLs in one environment. Private-use scheme URIs have no web origin
 * and are skipped.
 */
function originsOfCallbackUrls(
  callback_urls: readonly SchemaVaultsAppCallbackUrlRef[],
): string[] {
  const origins = new Set<string>();
  for (const ref of callback_urls) {
    try {
      const url = new URL(ref.callback_url);
      if (
        (url.protocol === "https:" || url.protocol === "http:") &&
        url.origin !== "null"
      ) {
        origins.add(url.origin);
      }
    } catch {
      // ignore unparsable rows
    }
  }
  return [...origins];
}

/**
 * Get the allowed origins for a client app in a specific environment.
 *
 * Console-managed apps register their origins explicitly (APP_DOMAINS).
 * A client registered through RFC 7591 dynamic client registration has
 * no domains — registration only carries redirect URIs — so for those
 * apps the origins of their registered http(s) callback URLs are allowed
 * as well, which lets a browser-based dynamic client (a single-page MCP
 * client, say) call the token endpoint from the page it redirects to.
 */
export async function getAppAllowedOriginsForEnvironment(
  client_app_id: AppId,
  environment: SchemaVaultsAppEnvironment,
  dbh: ServerlessDatabase
): Promise<readonly string[]> {
  const appRegistry = new SchemaVaultsAppRegistry(dbh.db);
  const allDomains: readonly SchemaVaultsAppDomainRef[] =
    await appRegistry.getAppDomains(client_app_id);
  const domainsForEnv = allDomains.filter((d) => d.environment === environment);
  const origins: string[] = domainsForEnv.map((d) => d.domain);

  const app: SchemaVaultsApp | null = await getApp(dbh.db, client_app_id);
  if (app && isDynamicallyRegisteredClient(app)) {
    const callbackUrls = await appRegistry.getAppCallbackUrlsForEnvironment(
      client_app_id,
      environment,
    );
    for (const origin of originsOfCallbackUrls(callbackUrls)) {
      if (!origins.includes(origin)) {
        origins.push(origin);
      }
    }
  }

  return origins;
}

/**
 * Check if an origin is in the list of allowed origins
 */
export function isOriginAllowedForClientApp(
  origin: string,
  allowedOrigins: readonly string[]
): boolean {
  return isOriginInAllowedList(origin, allowedOrigins);
}

/**
 * Check whether an OAuth2 `redirect_uri` belongs to a client app's
 * registered allowed-origins list for the given environment. The URI is
 * parsed and its origin (scheme + host + port) is compared via
 * {@link isOriginAllowedForClientApp}. A malformed URI is rejected.
 *
 * This is only the origin-fallback tier: it accepts ANY path on a
 * registered origin, which is unsafe for public clients. Code that asks
 * "is this redirect_uri safe to issue an authorization code for?" must
 * call `isRedirectUriRegisteredForClientApp`
 * (`@/lib/oauth2/validate-redirect-uri`), which consults explicit
 * callback URLs first and only falls back here for confidential
 * clients (never for the hardcoded auth server app).
 */
export function isRedirectUriAllowedForClientApp(
  redirect_uri: string,
  allowedOrigins: readonly string[],
): boolean {
  let url: URL;
  try {
    url = new URL(redirect_uri);
  } catch {
    return false;
  }
  return isOriginAllowedForClientApp(url.origin, allowedOrigins);
}

/**
 * Build CORS headers for an allowed origin
 */
export function buildCorsHeaders(origin: string, methods: string = "POST, OPTIONS"): HeadersInit {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
    Vary: "Origin",
  };
}

export type CorsValidationResult =
  | { allowed: true; origin: string; skipCorsHeaders?: false }
  | { allowed: true; skipCorsHeaders: true; origin?: undefined }
  | { allowed: false; error: string; origin?: string };

export interface CorsValidationOptions {
  client_app_id: AppId;
  request: NextRequest;
}

/**
 * Validate CORS for a client app request
 *
 * Web apps (web: true) MUST have an Origin header - returns error if missing
 * Native apps (web: false) can omit Origin header - if omitted, CORS headers are skipped
 */
export async function validateCorsForClientApp(
  opts: CorsValidationOptions,
  dbh: ServerlessDatabase,
  debug: boolean = false
): Promise<CorsValidationResult> {
  const { client_app_id, request } = opts;
  const origin: string | null = getOriginFromRequest(request);
  const method: string = request.method;
  const environment = getAppEnvironment();

  const app: SchemaVaultsApp | null = await getApp(dbh.db, client_app_id, debug);

  if (!app) {
    return { allowed: false, error: "App not found" };
  }

  // Web apps MUST have an Origin header
  if (app.web && !origin && method !== "GET") {
    return { allowed: false, error: "Web apps must include Origin header" };
  }

  // GET requests are allowed for same-origin (which wouldn't include an Origin header) on web apps
  if (app.web && !origin && method === 'GET') {
    return { allowed: true, skipCorsHeaders: true };
  }

  // Native apps without Origin are allowed (no CORS headers needed)
  if (!app.web && !origin) {
    return { allowed: true, skipCorsHeaders: true };
  }

  // At this point origin is definitely set
  if (!origin) {
    return { allowed: false, error: "Origin header required" };
  }

  // Validate origin against allowed domains
  const allowedOrigins = await getAppAllowedOriginsForEnvironment(
    client_app_id,
    environment,
    dbh
  );

  if (debug) {
    console.log(`[validateCorsForClientApp] Received allowed origins for app '${client_app_id}' (environment: ${environment}): `, allowedOrigins)
  }

  const allowed = isOriginAllowedForClientApp(origin, allowedOrigins);
  if (!allowed) {
    if (debug) {
      console.warn(`[validateCorsForClientApp] Origin '${origin}' is not allowed for app '${client_app_id}'!`)
    }
    return {
      allowed: false,
      error: `Origin '${origin}' is not allowed for app '${client_app_id}'!`,
      origin,
    };
  }

  if (debug) {
    console.log(`[validateCorsForClientApp] Allowing origin '${origin}'!`)
  }

  return { allowed: true, origin };
}

/**
 * Handle a CORS preflight (OPTIONS) request for a client app
 */
export async function handleCorsPreflightForClientApp(
  client_app_id: AppId,
  req: NextRequest,
  dbh: ServerlessDatabase,
  methods?: string,
): Promise<NextResponse> {
  if (!appIdSchema.safeParse(client_app_id).success) {
    return NextResponse.json(
      { success: false, error: true, message: "Invalid client_app_id" },
      { status: 400 }
    );
  }

  const corsResult = await validateCorsForClientApp(
    { client_app_id, request: req },
    dbh
  );

  if (!corsResult.allowed) {
    return NextResponse.json(
      { success: false, error: true, message: corsResult.error },
      { status: 403 }
    );
  }

  // Native app without origin - return 204 with no CORS headers
  if (corsResult.skipCorsHeaders) {
    return new NextResponse(null, { status: 204 });
  }

  // Return 204 No Content with CORS headers
  const corsHeaders = buildCorsHeaders(corsResult.origin, methods);
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders,
  });
}

/**
 * Apply CORS headers to an existing response if appropriate
 */
export async function applyCorsHeadersToResponse(
  response: NextResponse,
  client_app_id: AppId,
  req: NextRequest,
  dbh: ServerlessDatabase,
  methods?: string,
): Promise<NextResponse> {
  const corsResult = await validateCorsForClientApp(
    { client_app_id, request: req },
    dbh
  );

  // If CORS validation failed, return the original response
  // (The caller should have already checked CORS and returned an error if needed)
  if (!corsResult.allowed || corsResult.skipCorsHeaders) {
    return response;
  }

  // Apply CORS headers to the response
  const corsHeaders = buildCorsHeaders(corsResult.origin, methods);
  for (const [key, value] of Object.entries(corsHeaders)) {
    response.headers.set(key, value);
  }

  return response;
}

/**
 * Apply CORS headers to a response based on a pre-computed CORS validation result.
 *
 * Use this when CORS has already been validated earlier in the request handler
 * and you want to apply the same allowance to multiple responses (e.g. error
 * branches) without re-running the database lookup each time.
 *
 * When the result indicates that CORS was not allowed or that headers should be
 * skipped (e.g. native apps without an Origin header), the response is returned
 * unchanged.
 */
export function applyCorsHeadersFromResult<R extends NextResponse>(
  response: R,
  corsResult: CorsValidationResult,
  methods?: string,
): R {
  if (!corsResult.allowed || corsResult.skipCorsHeaders || !corsResult.origin) {
    return response;
  }
  const corsHeaders = buildCorsHeaders(corsResult.origin, methods);
  for (const [key, value] of Object.entries(corsHeaders)) {
    response.headers.set(key, value);
  }
  return response;
}
