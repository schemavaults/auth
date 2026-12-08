/**
 * Whether a browser request comes from the auth server's own origin. The
 * cross-site half of the auth server's CSRF protection, shared by:
 *
 * - the login CSRF guard (`evaluateCredentialPost()`: login, register, MFA
 *   verify), which also requires an `application/json` body;
 * - the session CSRF guard (`evaluateCookieCredential()`): the API's cookie
 *   resolvers, which refuse a session cookie as the credential of a
 *   state-changing request from another origin.
 *
 * `SameSite=Strict` session cookies do not stop these requests: browsers
 * treat every subdomain of the registrable domain (`*.schemavaults.com`) as
 * the same site, so a page on any sibling subdomain can post a form to the
 * auth server WITH the user's cookies. Only the origin tells them apart.
 *
 * A browser that says where the request comes from must say it comes from
 * the auth server itself: `Sec-Fetch-Site` must not be `cross-site` or
 * `same-site` (a sibling subdomain is another origin), and `Origin`, when
 * present, must name this host. Browsers send `Origin` on every POST (`null`
 * for opaque origins and for `Referrer-Policy: no-referrer` forms, which is
 * refused), so only non-browser callers (servers, CLIs, tests) omit both
 * headers, and they cannot carry a victim's cookies.
 *
 * Pure (no Next.js or environment access) so it can be unit-tested.
 */

/** The `error` code of the 403 refusing a cross-site request. */
export const CROSS_SITE_REQUEST_ERROR = "cross_site_request";

/** `Sec-Fetch-Site` values that mark a request as initiated by another origin. */
const FOREIGN_FETCH_SITES: ReadonlySet<string> = new Set(["cross-site", "same-site"]);

export type RequestOriginVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: typeof CROSS_SITE_REQUEST_ERROR };

export interface EvaluateRequestOriginOptions {
  /**
   * The auth server's configured public URL. Its origin is accepted in
   * addition to the request's own `Host` / `X-Forwarded-Host`, for
   * deployments whose proxy rewrites `Host`.
   */
  readonly authServerUrl?: string | null;
}

/** `host[:port]` of `authority` as a URL with `protocol` would spell it (default port dropped). */
function normalizeHost(authority: string, protocol: string): string | null {
  try {
    return new URL(`${protocol}//${authority.trim()}`).host;
  } catch {
    return null;
  }
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Whether the `Origin` header names the server the request was sent to: its
 * host matches `X-Forwarded-Host` (set by the reverse proxy) or `Host`, or the
 * whole origin matches the configured auth server URL. Neither host header
 * can be forged by a cross-site page without a CORS preflight.
 */
export function isOwnOrigin(
  origin: string,
  headers: Headers,
  authServerUrl: string | null | undefined,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    // Includes the opaque origin `null`.
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;

  if (authServerUrl && originOf(authServerUrl) === parsed.origin) return true;

  const forwardedHost: string | undefined = headers.get("x-forwarded-host")?.split(",")[0];
  const candidates: (string | null | undefined)[] = [forwardedHost, headers.get("host")];
  return candidates.some(
    (candidate) =>
      typeof candidate === "string" &&
      candidate.trim().length > 0 &&
      normalizeHost(candidate, parsed.protocol) === parsed.host,
  );
}

/**
 * Refuses a request whose `Sec-Fetch-Site` or `Origin` names another origin
 * than the auth server's (see the module comment); accepts requests that
 * send neither header.
 */
export function evaluateRequestOrigin(
  headers: Headers,
  options: EvaluateRequestOriginOptions = {},
): RequestOriginVerdict {
  const fetchSite: string | undefined = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite !== undefined && FOREIGN_FETCH_SITES.has(fetchSite)) {
    return { allowed: false, reason: CROSS_SITE_REQUEST_ERROR };
  }

  const origin: string | null = headers.get("origin");
  if (origin !== null && !isOwnOrigin(origin, headers, options.authServerUrl)) {
    return { allowed: false, reason: CROSS_SITE_REQUEST_ERROR };
  }

  return { allowed: true };
}
