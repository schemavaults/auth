/**
 * Login CSRF protection for the endpoints that sign a browser in from
 * credentials in the request body (`POST /api/auth/login`, `/register`,
 * `/mfa/verify`). Without it a page on another site could post a form whose
 * body parses as a valid login for the ATTACKER's account and sign the
 * victim's browser in to it: whatever the victim then enrolls or approves
 * (a passkey, a third-party consent) would land in the attacker's account.
 *
 * Two independent checks, both cheap and made before the body is read:
 *
 * 1. The body must be labelled `application/json`. HTML forms can only send
 *    `application/x-www-form-urlencoded`, `multipart/form-data` or
 *    `text/plain`, and a cross-origin `fetch` / `sendBeacon` that labels its
 *    body `application/json` needs a CORS preflight, which these routes never
 *    grant. A missing Content-Type is refused too (a no-cors `fetch` of an
 *    untyped Blob sends none).
 * 2. A browser that says where the request comes from must say it comes from
 *    the auth server itself: `Sec-Fetch-Site` must not be `cross-site` or
 *    `same-site` (a sibling subdomain is another origin), and `Origin`, when
 *    present, must name this host. Browsers send `Origin` on every POST
 *    (`null` for opaque origins and for `Referrer-Policy: no-referrer`
 *    forms, which is refused), so only non-browser callers (servers, CLIs,
 *    tests) omit both headers, and they cannot carry a victim's cookies.
 *
 * The auth server's own pages call these endpoints with a same-origin
 * `fetch` labelled `application/json` (`sendAuthenticateRequest()` /
 * `verifyMfaChallenge()` of the client SDK), so they pass both checks.
 *
 * This module is pure (no Next.js or environment access) so it can be
 * unit-tested; `refuseCrossSiteCredentialPost()` wraps it for handlers.
 */

/** The only media type these endpoints accept. */
export const CREDENTIAL_POST_MEDIA_TYPE = "application/json";

/** `Sec-Fetch-Site` values that mark a request as initiated by another origin. */
const FOREIGN_FETCH_SITES: ReadonlySet<string> = new Set(["cross-site", "same-site"]);

export type CredentialPostVerdict =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly status: 403 | 415;
      readonly reason: "unsupported_media_type" | "cross_site_request";
      readonly message: string;
    };

export interface EvaluateCredentialPostOptions {
  /**
   * The auth server's configured public URL. Its origin is accepted in
   * addition to the request's own `Host` / `X-Forwarded-Host`, for
   * deployments whose proxy rewrites `Host`.
   */
  readonly authServerUrl?: string | null;
}

const CROSS_SITE_VERDICT: CredentialPostVerdict = {
  allowed: false,
  status: 403,
  reason: "cross_site_request",
  message: "Cross-site requests are not accepted: sign in from the auth server's own pages",
};

/** Lower-cased media type of the Content-Type header, without parameters. */
export function mediaTypeOf(headers: Headers): string | null {
  const header: string | null = headers.get("content-type");
  if (header === null) return null;
  const type: string = (header.split(";")[0] ?? "").trim().toLowerCase();
  return type.length > 0 ? type : null;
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

/** Decides whether a credential-carrying POST may proceed (see the module comment). */
export function evaluateCredentialPost(
  headers: Headers,
  options: EvaluateCredentialPostOptions = {},
): CredentialPostVerdict {
  const mediaType: string | null = mediaTypeOf(headers);
  if (mediaType !== CREDENTIAL_POST_MEDIA_TYPE) {
    return {
      allowed: false,
      status: 415,
      reason: "unsupported_media_type",
      message: `Expected an ${CREDENTIAL_POST_MEDIA_TYPE} request body but received ${mediaType ?? "none"}`,
    };
  }

  const fetchSite: string | undefined = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite !== undefined && FOREIGN_FETCH_SITES.has(fetchSite)) return CROSS_SITE_VERDICT;

  const origin: string | null = headers.get("origin");
  if (origin !== null && !isOwnOrigin(origin, headers, options.authServerUrl)) {
    return CROSS_SITE_VERDICT;
  }

  return { allowed: true };
}
