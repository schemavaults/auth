import "server-only";
import { deleteCookie } from "cookies-next/server";
import type { NextRequest, NextResponse } from "next/server";
import type { AppId } from "@schemavaults/app-definitions";
import {
  RefreshTokenCookieName,
  RefreshTokenExpiryCookieName,
} from "@schemavaults/auth-server-sdk/RefreshTokenCookieNames";
import getHostname from "@/lib/hostname";

export interface ClearRefreshTokenCookiesOptions {
  req: NextRequest;
  res: NextResponse;
  client_app_id: AppId;
  debug?: boolean;
  /** Prefix of the debug log lines (the route doing the clearing). */
  log_prefix?: string;
}

/**
 * Clears a client app's refresh token cookies on `res`: the HTTP-only
 * refresh token itself and its readable expiry marker, on the request's
 * host. What `POST /api/auth/logout/{client_app_id}` does once it has
 * revoked the session; `DELETE /api/me` reuses it to sign the browser out
 * of a deleted account. Throws when the cookies cannot be cleared.
 */
export async function clearRefreshTokenCookies({
  req,
  res,
  client_app_id,
  debug = false,
  log_prefix = "[clearRefreshTokenCookies]",
}: ClearRefreshTokenCookiesOptions): Promise<void> {
  const refresh_token_cookie_name: string = RefreshTokenCookieName(client_app_id);
  const refresh_token_expiry_cookie_name: string = RefreshTokenExpiryCookieName(client_app_id);

  const domain: string = getHostname(req);
  if (debug) {
    console.log(`${log_prefix} Deleting cookie with ID '${refresh_token_cookie_name}' from domain '${domain}'`);
  }
  await deleteCookie(refresh_token_cookie_name satisfies string, {
    httpOnly: true,
    req,
    res,
    domain,
  });
  if (debug) {
    console.log(
      `${log_prefix} Deleting cookie with ID '${refresh_token_expiry_cookie_name}' from domain '${domain}'`,
    );
  }
  await deleteCookie(refresh_token_expiry_cookie_name satisfies string, {
    httpOnly: false,
    req,
    res,
    domain,
  });
}

export default clearRefreshTokenCookies;
