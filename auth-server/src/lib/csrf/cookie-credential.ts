import { evaluateRequestOrigin, type EvaluateRequestOriginOptions } from "./request-origin";

/**
 * Whether a cookie may be the credential of a request (session CSRF
 * protection of the auth server's API). The auth server's session cookies are
 * `SameSite=Strict`, but browsers send them on requests from every sibling
 * subdomain (one site), so a page on one could post a form that acts as the
 * signed-in user: record a consent to its app, create an app or an
 * organization, invite someone. The cookie resolvers of the API therefore
 * only accept a cookie on a state-changing request that comes from the auth
 * server's own origin (`evaluateRequestOrigin()`):
 *
 * - `"use"`: a safe method (GET / HEAD / OPTIONS: operations must not change
 *   state on them), or a request from the auth server's own pages or from a
 *   non-browser caller (no `Origin` / `Sec-Fetch-Site`).
 * - `"ignore"`: a browser request from another origin that also carries an
 *   `Authorization` header. A page on another origin cannot make a browser
 *   send one without a CORS preflight, so that header is the credential to
 *   check, not the ambient cookie.
 * - `"refuse"`: a browser request from another origin with nothing but the
 *   cookie: 403 `cross_site_request`.
 *
 * Pure (no Next.js or environment access) so it can be unit-tested.
 */
export type CookieCredentialVerdict = "use" | "ignore" | "refuse";

/** Methods that must not change state, so a cookie may authenticate them from any origin. */
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

export function evaluateCookieCredential(
  request: { readonly method: string; readonly headers: Headers },
  options: EvaluateRequestOriginOptions = {},
): CookieCredentialVerdict {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return "use";
  if (evaluateRequestOrigin(request.headers, options).allowed) return "use";
  return request.headers.has("authorization") ? "ignore" : "refuse";
}
