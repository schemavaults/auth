import "server-only";
import type { PotentiallyValidTokenSource, UserData } from "@schemavaults/auth-common";
import type {
  CreateGuardFromTokenSourcesOptions,
  IRouteGuard,
} from "@schemavaults/auth-server-sdk";
import type { UserAuthPrincipal } from "@schemavaults/openapi-operations";
import getAuthServerAppId from "@/lib/config/auth-server-app-id";
import RouteGuardFactory from "@/lib/RouteGuardFactory";
import reportServerException from "@/lib/reportServerException";
import type { AuthServerApiContext } from "../context";
import { principalFromRouteGuard } from "./principal-from-route-guard";

/**
 * Verifies one candidate token with the auth server's own route guard
 * factory (local keyset store + revocation check) and turns the result
 * into a {@link UserAuthPrincipal}: every scheme it backs is a
 * `principal: "user"` scheme.
 *
 * Semantics match the retired `withAuthenticatedApiRouteGuard` wrapper:
 * - a token that does not verify resolves nobody (`null`), so the next
 *   accepted scheme is tried instead of failing the request outright;
 * - a token that verified but was revoked (logout, password reset) fails
 *   the request with 401, whatever other credentials were presented;
 * - a disabled account is refused with 403.
 *
 * The principal also carries the token's RFC 8693 actor, so an operation's
 * `delegatedCallers: "refused"` holds here too (`principalFromRouteGuard()`).
 *
 * Pass `refresh_token_app_id` whenever `source` is a refresh token: every
 * client app's refresh tokens verify against the auth server's keyset, so
 * only the `app` claim says whose session it is.
 */
export async function principalFromTokenSource(
  context: AuthServerApiContext,
  schemeName: string,
  source: PotentiallyValidTokenSource,
  options: CreateGuardFromTokenSourcesOptions = {},
): Promise<UserAuthPrincipal<UserData> | null> {
  let guard: IRouteGuard;
  try {
    guard = await new RouteGuardFactory(context.db, context.redis).createGuardFromTokenSources(
      "authenticated",
      [source],
      getAuthServerAppId(),
      options,
    );
  } catch (e: unknown) {
    // A token that does not verify yields a guard without a user; a throw
    // here is a misconfiguration (auth server app id, key manager) or a
    // bug, which would otherwise only look like "Authentication required".
    console.error(`[api/auth-resolvers] Could not verify ${source.sourceHint ?? source.type}:`, e);
    await reportServerException(e, {
      op_name: "principalFromTokenSource.createGuardFromTokenSources",
      context: { scheme: schemeName, token_source: source.sourceHint ?? source.type },
      throttle_ms: 60_000,
    });
    return null;
  }

  return principalFromRouteGuard(context, schemeName, guard);
}
