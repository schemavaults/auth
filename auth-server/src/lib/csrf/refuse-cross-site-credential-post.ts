import "server-only";
import { getAuthServerUrl } from "@schemavaults/app-definitions";
import type { AuthenticateResult } from "@schemavaults/auth-common";
import { NextResponse } from "next/server";
import { evaluateCredentialPost, type CredentialPostVerdict } from "./cross-site-credential-post";

function configuredAuthServerUrl(): string | null {
  try {
    return getAuthServerUrl();
  } catch {
    // A malformed SCHEMAVAULTS_AUTH_SERVER_URL fails loudly elsewhere; the
    // request's own Host still identifies the auth server here.
    return null;
  }
}

/**
 * Login CSRF guard for handlers that sign the browser in from credentials in
 * the body. Call it before reading the body or counting rate limits:
 *
 * ```ts
 * const refused = refuseCrossSiteCredentialPost(req);
 * if (refused) return refused;
 * ```
 *
 * Returns null when the request may proceed, otherwise the response to send:
 * 415 when the body is not labelled `application/json`, 403 when the browser
 * says the request comes from another origin. Both use the `AuthenticateResult`
 * failure envelope the endpoints already answer with.
 */
export function refuseCrossSiteCredentialPost(req: { readonly headers: Headers }): NextResponse | null {
  const verdict: CredentialPostVerdict = evaluateCredentialPost(req.headers, {
    authServerUrl: configuredAuthServerUrl(),
  });
  if (verdict.allowed) return null;
  return NextResponse.json(
    { kind: "failure", success: false, message: verdict.message } satisfies AuthenticateResult,
    { status: verdict.status },
  );
}
