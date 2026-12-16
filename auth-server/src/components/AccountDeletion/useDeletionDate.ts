"use client";

import { useSyncExternalStore } from "react";
import { getAccountDeletionDaysRemaining } from "@/lib/account-deletion/policy";

export interface DeletionDate {
  /** ISO 8601, for `<time dateTime>`. */
  iso: string;
  /** In the viewer's locale and time zone; null until hydrated. */
  label: string | null;
  /** Whole days left (rounded up); null until hydrated. */
  days_remaining: number | null;
}

const MINUTE_MS = 60_000;

function subscribe(): () => void {
  return (): void => {};
}

/**
 * The browser's clock, to the minute: a snapshot must not change between
 * two reads within a render, and the days left do not need more. Rounded
 * up, not down: rounded down, a request made seconds ago would look as if it
 * were made in the future and show one day more than its grace period.
 */
function getClientNow(): number {
  return Math.ceil(Date.now() / MINUTE_MS) * MINUTE_MS;
}

function getServerNow(): null {
  return null;
}

/**
 * The deletion date in the viewer's locale, and the days left. Both depend
 * on the browser (locale, time zone, clock), so they are null during the
 * server render and hydration, and filled in right after: rendering them on
 * the server would not match what the browser renders.
 */
export function useDeletionDate(scheduled_for: number): DeletionDate {
  const now: number | null = useSyncExternalStore(subscribe, getClientNow, getServerNow);
  const iso: string = new Date(scheduled_for).toISOString();
  if (now === null) {
    return { iso, label: null, days_remaining: null };
  }
  return {
    iso,
    label: new Date(scheduled_for).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" }),
    days_remaining: getAccountDeletionDaysRemaining(scheduled_for, now),
  };
}

export function formatDays(days: number): string {
  return `${days} day${days === 1 ? "" : "s"}`;
}

export default useDeletionDate;
