import "server-only";
import { configuredAuthServerUrl } from "./configured-auth-server-url";
import { evaluateRequestOrigin } from "./request-origin";

/** The `error` code of the refusal (`ErrorResponse` envelope). */
export const CROSS_SITE_REQUEST_ERROR = "cross_site_request";

export interface CrossSiteSessionRequestRefusal {
  readonly success: false;
  readonly error: typeof CROSS_SITE_REQUEST_ERROR;
  readonly message: string;
}

/**
 * Session CSRF guard for operations that act on the signed-in user's session
 * cookie to record a consent or mint an authorization code
 * (`POST /api/apps/{app_id}/authorize`,
 * `POST /api/auth/session/generate-authorization-code`,
 * `POST /api/auth/device/approve`). The session cookie is `SameSite=Strict`,
 * but browsers send it on requests from every sibling subdomain (they are
 * the same site), so without this a page on one could record the user's
 * consent to the attacker's app and then collect a code through a silent
 * (`prompt=none`) sign-in that never shows a consent screen.
 *
 * Call it first in the handler and answer 403 with the refusal:
 *
 * ```ts
 * const crossSite = crossSiteSessionRequestRefusal(ctx.request);
 * if (crossSite) return ctx.json(403, crossSite);
 * ```
 *
 * Null when the request may proceed: it comes from the auth server's own
 * pages, or from a non-browser caller (no `Origin` / `Sec-Fetch-Site`). Such
 * operations must also keep their JSON bodies strict (no
 * `lenientContentType`), so that what an HTML form can send is refused with
 * 415 before the handler runs.
 */
export function crossSiteSessionRequestRefusal(request: {
  readonly headers: Headers;
}): CrossSiteSessionRequestRefusal | null {
  const verdict = evaluateRequestOrigin(request.headers, {
    authServerUrl: configuredAuthServerUrl(),
  });
  if (verdict.allowed) return null;
  return {
    success: false,
    error: CROSS_SITE_REQUEST_ERROR,
    message:
      "Cross-site requests are not accepted: approve applications from the auth server's own pages",
  };
}
