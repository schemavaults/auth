import "server-only";

import type { MfaProof, UserData } from "@schemavaults/auth-common";
import { AccessTokenCookieName, AccessTokenExpiryCookieName } from "@schemavaults/auth-common";
import type { Kysely } from "@schemavaults/dbh";
import { deleteCookie } from "cookies-next/server";
import { NextResponse } from "next/server";
import { evaluateMfaProof } from "@/app/api/auth/mfa/verify/evaluate-proof";
import { AccountDeletionRefusedError, deleteOwnAccount } from "@/lib/account-deletion/delete-own-account";
import { isAccountDeletionEmailConfirmed } from "@/lib/account-deletion/policy";
import { toNextRequest } from "@/lib/api/next-request";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { MfaRegistry, UserNotFoundError, UserRegistry, type UserDocument } from "@/lib/auth-db";
import type { DeleteUserResult } from "@/lib/auth-db/users/delete-user";
import captureServerException from "@/lib/captureServerException";
import clearRefreshTokenCookies from "@/lib/clearRefreshTokenCookies";
import getAuthServerAppId from "@/lib/config/auth-server-app-id";
import { deleteStepUpChallenge, getStepUpChallenge } from "@/lib/mfa";
import { mfaProofFailureLockoutResponse, recordMfaProofFailure } from "@/lib/mfa/proof-failure-lockout";
import {
  checkRateLimitCounts,
  clearLoginLockouts,
  extractClientIp,
  incrementRateLimitCounters,
  LOGIN_ACCOUNT_LOCKOUT,
  loginLockoutChecks,
  rateLimitResponse,
  type RateLimitCheck,
} from "@/lib/rate-limit";
import type { RedisCache } from "@/lib/redis";

export const DELETE_MY_ACCOUNT_ROUTE = "/api/me";

/** Machine readable codes of the handler's own 4xx answers. */
export const DELETE_MY_ACCOUNT_ERRORS = {
  serviceAccount: "service_account_refused",
  emailMismatch: "email_confirmation_mismatch",
  mfaProofRequired: "mfa_proof_required",
  invalidPassword: "invalid_password",
  invalidMfaProof: "invalid_mfa_proof",
  notFound: "account_not_found",
} as const;

export interface DeleteMyAccountInput {
  readonly request: Request;
  readonly user: UserData;
  readonly body: {
    readonly email_confirmation: string;
    readonly password: string;
    readonly mfa_proof?: MfaProof | undefined;
  };
  readonly db: Kysely<AuthDatabase>;
  readonly redis: RedisCache;
  readonly debug: boolean;
}

function errorResponse(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ success: false, error, message }, { status });
}

/**
 * The failure-counted login lockouts a wrong password here counts against
 * (see the `rate-limiting` skill): the same budgets as `POST
 * /api/auth/login`, so this endpoint gives nobody extra guesses at the
 * password, and while they are spent the right password is refused here
 * too. Without a client IP only the account-wide one applies.
 */
function passwordLockoutChecks(ip: string | null, email: string): RateLimitCheck[] {
  return ip ? loginLockoutChecks({ ip, email }) : [{ config: LOGIN_ACCOUNT_LOCKOUT, identifiers: { email } }];
}

/**
 * Signs the browser out of the deleted account: clears the auth server's
 * session (refresh token) cookies the way logout does, and its first-party
 * access token cookies. A failure is recorded, not answered: the account
 * is already gone, and its tokens no longer refresh.
 */
async function clearSessionCookies(
  db: Kysely<AuthDatabase>,
  request: Request,
  res: NextResponse,
  uid: string,
  debug: boolean,
): Promise<void> {
  const req = toNextRequest(request);
  const auth_server_app_id = getAuthServerAppId();
  try {
    await clearRefreshTokenCookies({
      req,
      res,
      client_app_id: auth_server_app_id,
      debug,
      log_prefix: `[DELETE ${DELETE_MY_ACCOUNT_ROUTE}]`,
    });
    // Set by the auth client in the page, without a Domain attribute.
    await deleteCookie(AccessTokenCookieName(auth_server_app_id), { req, res });
    await deleteCookie(AccessTokenExpiryCookieName(auth_server_app_id), { req, res });
  } catch (e: unknown) {
    await captureServerException(db, e, {
      op_name: "DELETE_me.clearSessionCookies",
      route: DELETE_MY_ACCOUNT_ROUTE,
      uid,
    });
  }
}

/**
 * `DELETE /api/me`: the signed-in user deletes their own account.
 *
 * Order of the checks (each answers before the next runs):
 * 1. service accounts are refused (403);
 * 2. the typed e-mail address must be the account's (400);
 * 3. an account with MFA must send a proof (400);
 * 4. the login lockouts and the MFA proof lockout must not be spent (429),
 *    before any secret is checked;
 * 5. the password (401, counted against the login lockouts), then the MFA
 *    proof (401, counted against the MFA proof lockout);
 * 6. the refusal rules and the delete, in one transaction (409 / 200).
 *
 * Records no audit event: the account's own rows are deleted with it, and
 * a row in an organization's log would keep its address after the account
 * is gone. Sends no e-mail.
 */
export async function handleDeleteMyAccount(input: DeleteMyAccountInput): Promise<Response> {
  const { request, user, body, db, redis, debug } = input;

  // 1. Machine identities have no password and belong to their app.
  if (user.service_account === true) {
    return errorResponse(
      403,
      DELETE_MY_ACCOUNT_ERRORS.serviceAccount,
      "Service accounts cannot delete themselves; remove the app's service account instead.",
    );
  }

  const userRegistry = new UserRegistry(db, debug);
  let account: UserDocument | null;
  try {
    account = await userRegistry.getUserByUID(user.uid);
  } catch (e: unknown) {
    await captureServerException(db, e, {
      op_name: "DELETE_me.getUserByUID",
      route: DELETE_MY_ACCOUNT_ROUTE,
      uid: user.uid,
    });
    return errorResponse(500, "internal_error", "Failed to load your account");
  }
  if (!account) {
    return errorResponse(404, DELETE_MY_ACCOUNT_ERRORS.notFound, "Account not found");
  }
  if (typeof account.service_account_app_id === "string") {
    return errorResponse(
      403,
      DELETE_MY_ACCOUNT_ERRORS.serviceAccount,
      "Service accounts cannot delete themselves; remove the app's service account instead.",
    );
  }

  // 2. The typed confirmation names this very account.
  if (!isAccountDeletionEmailConfirmed(body.email_confirmation, account.email)) {
    return errorResponse(
      400,
      DELETE_MY_ACCOUNT_ERRORS.emailMismatch,
      "The e-mail address you typed is not your account's address.",
    );
  }

  const mfaRegistry = new MfaRegistry(db);
  try {
    // 3. An account protected by a second factor needs it here too.
    const verifiedFactors = await mfaRegistry.listVerifiedFactorsForUser(account.uid);
    const mfaEnabled: boolean = verifiedFactors.length > 0;
    if (mfaEnabled && !body.mfa_proof) {
      return errorResponse(
        400,
        DELETE_MY_ACCOUNT_ERRORS.mfaProofRequired,
        "Your account uses multi-factor authentication: include a current authenticator code or a recovery code.",
      );
    }

    // 4. Lockouts first, so a spent budget refuses the right secret too.
    const ip: string | null = extractClientIp(request);
    const lockouts: RateLimitCheck[] = passwordLockoutChecks(ip, account.email);
    const lockedOut = await checkRateLimitCounts(redis.client, lockouts);
    if (lockedOut) {
      return rateLimitResponse(lockedOut);
    }
    if (mfaEnabled) {
      const mfaLockedOut = await mfaProofFailureLockoutResponse(redis.client, account.uid);
      if (mfaLockedOut) return mfaLockedOut;
    }

    // 5a. Re-authenticate with the password, as sign-in does.
    const { matches } = await userRegistry.comparePassword(account.uid, body.password);
    if (!matches) {
      await incrementRateLimitCounters(redis.client, lockouts);
      return errorResponse(401, DELETE_MY_ACCOUNT_ERRORS.invalidPassword, "Incorrect password.");
    }

    // 5b. Then the second factor, as the step-up proofs do.
    if (mfaEnabled && body.mfa_proof) {
      const proof: MfaProof = body.mfa_proof;
      let webauthnChallenge: string | null = null;
      if (proof.type === "webauthn") {
        // One-shot: consumed whatever the outcome.
        webauthnChallenge = await getStepUpChallenge(redis.client, account.uid);
        await deleteStepUpChallenge(redis.client, account.uid);
      }
      const proofValid: boolean = await evaluateMfaProof({
        mfaRegistry,
        uid: account.uid,
        proof,
        webauthnChallenge,
      });
      if (!proofValid) {
        await recordMfaProofFailure(redis.client, account.uid);
        return errorResponse(
          401,
          DELETE_MY_ACCOUNT_ERRORS.invalidMfaProof,
          "The authenticator code or recovery code was not accepted.",
        );
      }
    }
  } catch (e: unknown) {
    await captureServerException(db, e, {
      op_name: "DELETE_me.reauthenticate",
      route: DELETE_MY_ACCOUNT_ROUTE,
      uid: account.uid,
    });
    return errorResponse(500, "internal_error", "Failed to verify your credentials");
  }

  // 6. Refusal rules and the hard delete, atomically.
  let result: DeleteUserResult;
  try {
    result = await deleteOwnAccount(db, account.uid, debug);
  } catch (e: unknown) {
    if (e instanceof AccountDeletionRefusedError) {
      return NextResponse.json({ success: false, ...e.refusal }, { status: 409 });
    }
    if (e instanceof UserNotFoundError) {
      return errorResponse(404, DELETE_MY_ACCOUNT_ERRORS.notFound, "Account not found");
    }
    await captureServerException(db, e, {
      op_name: "DELETE_me.deleteOwnAccount",
      route: DELETE_MY_ACCOUNT_ROUTE,
      uid: account.uid,
    });
    return errorResponse(500, "internal_error", "Failed to delete your account");
  }

  // The address is no longer anyone's: drop its login failure counters
  // (Redis keys that name it), as a completed password reset does.
  await clearLoginLockouts(redis.client, { ip: extractClientIp(request), email: account.email });

  const response = NextResponse.json(
    {
      success: true as const,
      message: "Your account was deleted.",
      data: {
        deleted_uid: result.deleted_uid,
        deleted_organization_ids: [...result.deleted_organizations],
      },
    },
    { status: 200 },
  );
  await clearSessionCookies(db, request, response, account.uid, debug);
  return response;
}

export default handleDeleteMyAccount;
