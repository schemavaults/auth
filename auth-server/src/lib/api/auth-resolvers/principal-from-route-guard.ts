import "server-only";
import type { UserData } from "@schemavaults/auth-common";
import type { IRouteGuard, TokenActor } from "@schemavaults/auth-server-sdk";
import {
  type AuthPrincipalActor,
  OperationError,
  type UserAuthPrincipal,
} from "@schemavaults/openapi-operations";
import isUserInOrganization from "@/lib/isUserInOrganization";
import type { AuthServerApiContext } from "../context";

/** What {@link principalFromRouteGuard} reads of a route guard. */
export type VerifiedRouteGuard = Pick<IRouteGuard, "user" | "scope" | "actor" | "revoked">;

/**
 * A token's RFC 8693 actor (`act` claim) as the principal's `actor`, mapped
 * as `createSchemaVaultsAuthResolvers()` maps it for resource servers. The
 * outermost actor is the current one; prior actors are informational.
 */
export function toPrincipalActor(actor: TokenActor): AuthPrincipalActor {
  return {
    sub: actor.sub,
    ...(typeof actor.client_id === "string" ? { clientId: actor.client_id } : {}),
    ...(actor.prior_actor ? { actor: toPrincipalActor(actor.prior_actor) } : {}),
  };
}

/**
 * Turns the route guard that verified a token into a
 * {@link UserAuthPrincipal}:
 * - no user (the token did not verify) resolves nobody (`null`), so the
 *   next accepted scheme is tried;
 * - a revoked token (logout, password reset) fails the request with 401,
 *   whatever other credentials were presented;
 * - a disabled account is refused with 403.
 *
 * The principal carries the token's actor, so an operation's
 * `delegatedCallers: "refused"` holds on the auth server too. Its own
 * audience never gets delegated tokens (the issuance gate refuses it), so
 * this is defense in depth.
 */
export function principalFromRouteGuard(
  context: AuthServerApiContext,
  schemeName: string,
  guard: VerifiedRouteGuard,
): UserAuthPrincipal<UserData> | null {
  if (guard.revoked === true) {
    throw new OperationError(401, {
      error: "token_revoked",
      message: "Authentication failed, token has been revoked",
    });
  }

  const user: UserData | null = guard.user;
  if (!user) return null;

  if (user.disabled) {
    throw new OperationError(403, {
      error: "account_disabled",
      message: "Your account is disabled!",
    });
  }

  return {
    scheme: schemeName,
    user,
    isAdmin: user.admin === true,
    scope: guard.scope,
    ...(guard.actor ? { actor: toPrincipalActor(guard.actor) } : {}),
    getOrganizationRole: async (organization_id) => {
      try {
        return await isUserInOrganization(context.db, user, organization_id);
      } catch (e: unknown) {
        // isUserInOrganization() rejects malformed organization ids with a
        // TypeError; a malformed id can never name an organization the
        // user belongs to.
        if (e instanceof TypeError) return false;
        throw e;
      }
    },
  };
}
