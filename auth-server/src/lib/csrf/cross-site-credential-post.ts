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
 *    the auth server itself (`evaluateRequestOrigin()`, `./request-origin`):
 *    `Sec-Fetch-Site` must not be `cross-site` or `same-site` (a sibling
 *    subdomain is another origin), and `Origin`, when present, must name
 *    this host.
 *
 * The auth server's own pages call these endpoints with a same-origin
 * `fetch` labelled `application/json` (`sendAuthenticateRequest()` /
 * `verifyMfaChallenge()` of the client SDK), so they pass both checks.
 *
 * This module is pure (no Next.js or environment access) so it can be
 * unit-tested; `refuseCrossSiteCredentialPost()` wraps it for handlers.
 */

import {
  evaluateRequestOrigin,
  type EvaluateRequestOriginOptions,
} from "./request-origin";

/** The only media type these endpoints accept. */
export const CREDENTIAL_POST_MEDIA_TYPE = "application/json";

export type CredentialPostVerdict =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly status: 403 | 415;
      readonly reason: "unsupported_media_type" | "cross_site_request";
      readonly message: string;
    };

export type EvaluateCredentialPostOptions = EvaluateRequestOriginOptions;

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

  return evaluateRequestOrigin(headers, options).allowed ? { allowed: true } : CROSS_SITE_VERDICT;
}
