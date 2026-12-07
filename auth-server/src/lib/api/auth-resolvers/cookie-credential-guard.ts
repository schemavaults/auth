import "server-only";
import { OperationError, type HonoContext } from "@schemavaults/openapi-operations";
import {
  configuredAuthServerUrl,
  CROSS_SITE_REQUEST_ERROR,
  evaluateCookieCredential,
} from "@/lib/csrf";

/**
 * Session CSRF protection for every cookie scheme of the API: whether the
 * cookie found on the request may be its credential
 * (`evaluateCookieCredential()` in `@/lib/csrf`). Call it once the cookie
 * is known to be present, before verifying it:
 *
 * - true: verify the cookie;
 * - false: skip it (another origin, but an `Authorization` header carries
 *   the credential), so the next accepted scheme is tried;
 * - throws 403 `cross_site_request`: a state-changing request a browser
 *   sent from another origin, a sibling subdomain included, with nothing
 *   but the cookie.
 */
export function mayAuthenticateWithCookie(c: HonoContext): boolean {
  const verdict = evaluateCookieCredential(
    { method: c.req.method, headers: c.req.raw.headers },
    { authServerUrl: configuredAuthServerUrl() },
  );
  if (verdict === "use") return true;
  if (verdict === "ignore") return false;
  throw new OperationError(403, {
    error: CROSS_SITE_REQUEST_ERROR,
    message:
      "Cross-site requests are not accepted with the session cookie: use the auth server's own pages, or authenticate with an access token",
  });
}
