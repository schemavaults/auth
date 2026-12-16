"use client";

import useSWR, { type SWRResponse } from "swr";
import {
  MY_ACCOUNT_DELETION_ENDPOINT,
  type AccountDeletionStatus,
} from "@/lib/account-deletion/types";

export interface UseAccountDeletionStatusOptions {
  /**
   * SSR-preloaded status (from the `/account/deletion` server component) so
   * the card renders populated on first paint.
   */
  initialData?: AccountDeletionStatus;
  /** Skip the lookup (no signed-in user, or a service account). Default true. */
  enabled?: boolean;
}

async function fetchAccountDeletionStatus(): Promise<AccountDeletionStatus> {
  const response = await fetch(MY_ACCOUNT_DELETION_ENDPOINT, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  const data: unknown = body?.data;
  if (
    !response.ok ||
    body?.success !== true ||
    typeof data !== "object" ||
    data === null ||
    !("impact" in data) ||
    !Array.isArray((data as { blockers?: unknown }).blockers)
  ) {
    throw new Error(`Failed to load the account deletion status (status: ${response.status})`);
  }
  return data as AccountDeletionStatus;
}

/**
 * The signed-in user's account deletion status
 * (`GET /api/me/account-deletion`). Every caller shares one SWR key, so a
 * schedule or cancel on the `/account/deletion` page updates the dashboard
 * banner without a reload.
 */
export function useAccountDeletionStatus(
  options?: UseAccountDeletionStatusOptions,
): SWRResponse<AccountDeletionStatus, Error> {
  return useSWR<AccountDeletionStatus, Error>(
    options?.enabled === false ? null : MY_ACCOUNT_DELETION_ENDPOINT,
    fetchAccountDeletionStatus,
    { fallbackData: options?.initialData },
  );
}

export default useAccountDeletionStatus;
