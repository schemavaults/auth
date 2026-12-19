/**
 * Referrer policy: no auth server page sends its URL, path or query string,
 * in a `Referer` header, neither to another site nor to the auth server
 * itself.
 *
 * Some pages carry a secret in their query string, such as the e-mailed
 * account deletion cancellation link (`/auth/cancel-account-deletion?token=`),
 * and the sign-in pages carry OAuth parameters (`state`, `code_challenge`,
 * `redirect_uri`). Without this header, the URL leaks whenever the browser's
 * default policy applies: current browsers default to
 * `strict-origin-when-cross-origin`, which still sends the full URL with
 * every same-origin request (into the access logs of the auth server and its
 * reverse proxy), and older or reconfigured browsers send it to other sites
 * too (a link the user follows, a resource a page loads).
 *
 * The auth server never reads `Referer`, so `no-referrer`, the strictest
 * policy, costs nothing. It does change one other header: browsers send
 * `Origin: null` with a POST that is not a CORS-mode request (a native HTML
 * form submission, a `no-cors` fetch), and the CSRF guards
 * (`src/lib/csrf/request-origin.ts`) refuse that. So the auth server's pages
 * must post with `fetch()` in its default CORS mode, which keeps the real
 * `Origin`, as they all do.
 *
 * `next.config.ts` sends the header on every response through its
 * `headers()` rules, next to the frame protection headers
 * (`frame-protection.ts`). No route handler sets a `Referrer-Policy` of its
 * own: Next.js would drop it in favour of this one (`referrer-policy.test.ts`
 * pins that none does). This module imports nothing at runtime so that
 * `next.config.ts` can load it.
 */

import type { NextConfigHeaderRule } from "./frame-protection";

/** The `Referrer-Policy` that sends no `Referer` with any request. */
export const REFERRER_POLICY_NO_REFERRER = "no-referrer";

/**
 * The `headers()` rule of `next.config.ts` that sends
 * `Referrer-Policy: no-referrer` on every path.
 */
export function buildReferrerPolicyHeaderRules(): NextConfigHeaderRule[] {
  return [
    {
      // Not "/:path*": under Next.js's strict matching it misses "/".
      source: "/(.*)",
      headers: [{ key: "Referrer-Policy", value: REFERRER_POLICY_NO_REFERRER }],
    },
  ];
}
