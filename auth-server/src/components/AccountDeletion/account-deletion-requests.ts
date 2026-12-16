"use client";

import {
  ACCOUNT_DELETION_CANCEL_ENDPOINT,
  MY_ACCOUNT_DELETION_ENDPOINT,
  type AccountDeletionRequestView,
} from "@/lib/account-deletion/types";

/** What the account deletion endpoints answered, reduced to what the UI shows. */
export type AccountDeletionCallResult<T = undefined> =
  | { ok: true; message: string; data: T }
  | { ok: false; status: number; message: string; error?: string };

const NETWORK_ERROR_MESSAGE = "Could not reach the server. Check your connection and try again.";

async function call<T>(
  url: string,
  init: RequestInit,
  pickData: (body: { data?: unknown }) => T,
): Promise<AccountDeletionCallResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: "include", cache: "no-store", ...init });
  } catch (e: unknown) {
    console.error(`[account-deletion] ${init.method} ${url} failed:`, e);
    return { ok: false, status: 0, message: NETWORK_ERROR_MESSAGE };
  }
  const body = await response.json().catch(() => null);
  const message: string =
    typeof body?.message === "string" && body.message.length > 0
      ? body.message
      : `Something went wrong (status ${response.status}). Please try again.`;
  if (!response.ok || body?.success !== true) {
    return {
      ok: false,
      status: response.status,
      message,
      error: typeof body?.error === "string" ? body.error : undefined,
    };
  }
  return { ok: true, message, data: pickData(body) };
}

/** `POST /api/me/account-deletion`: schedules the deletion, confirmed with the password. */
export function requestAccountDeletion(
  password: string,
): Promise<AccountDeletionCallResult<AccountDeletionRequestView>> {
  return call(
    MY_ACCOUNT_DELETION_ENDPOINT,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    },
    (body) => (body.data as { request: AccountDeletionRequestView }).request,
  );
}

/** `DELETE /api/me/account-deletion`: keeps the signed-in account. */
export function withdrawAccountDeletion(): Promise<AccountDeletionCallResult> {
  return call(MY_ACCOUNT_DELETION_ENDPOINT, { method: "DELETE" }, () => undefined);
}

/** `POST /api/auth/account-deletion/cancel`: keeps the account with the e-mailed token. */
export function withdrawAccountDeletionWithToken(token: string): Promise<AccountDeletionCallResult> {
  return call(
    ACCOUNT_DELETION_CANCEL_ENDPOINT,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    },
    () => undefined,
  );
}
