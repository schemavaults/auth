"use client";

import { type ReactElement, type RefObject, useState } from "react";
import { Button } from "@schemavaults/ui";
import { AlertOctagon, Loader2, Undo2 } from "lucide-react";
import { useAuthServerFriendlyName } from "@/components/Wordmark";
import type { AccountDeletionRequestView } from "@/lib/account-deletion/types";
import { withdrawAccountDeletion } from "./account-deletion-requests";
import { AccountDeletionError } from "./AccountDeletionError";
import { formatDays, useDeletionDate } from "./useDeletionDate";

export interface AccountDeletionPendingPanelProps {
  request: AccountDeletionRequestView;
  /** The panel's heading, so the card can move focus to it once a deletion is scheduled. */
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onCancelled: () => Promise<void> | void;
  /** The request is already gone on the server (404): reload the status. */
  onStale: () => Promise<unknown> | void;
}

/** A pending deletion: when, whether the e-mail went out, and "Keep my account". */
export function AccountDeletionPendingPanel({
  request,
  headingRef,
  onCancelled,
  onStale,
}: AccountDeletionPendingPanelProps): ReactElement {
  const friendlyName: string = useAuthServerFriendlyName();
  const date = useDeletionDate(request.scheduled_for);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCancel(): Promise<void> {
    setCancelling(true);
    setError(null);
    const result = await withdrawAccountDeletion();
    setCancelling(false);
    if (result.ok) {
      await onCancelled();
      return;
    }
    setError(result.message);
    if (result.status === 404) {
      await onStale();
    }
  }

  return (
    <div
      data-testid="account-deletion-pending-panel"
      className="flex flex-col gap-3 rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm"
    >
      <h3
        ref={headingRef}
        tabIndex={-1}
        className="flex flex-row items-center gap-2 font-semibold text-destructive outline-none"
      >
        <AlertOctagon className="h-5 w-5 shrink-0" aria-hidden="true" />
        Your account is scheduled for deletion
      </h3>
      <p>
        {friendlyName} will delete your account on or shortly after{" "}
        <time dateTime={date.iso} className="font-semibold">
          {date.label ?? "the end of the grace period"}
        </time>
        {date.days_remaining !== null &&
          (date.days_remaining > 0
            ? ` (${formatDays(date.days_remaining)} left).`
            : ". The grace period has ended: the deletion happens at the next daily run.")}
        {date.days_remaining === null && "."} Until then your account keeps working as usual.
      </p>
      <p className="text-muted-foreground">
        {request.notification_sent
          ? "We sent you an e-mail with a link that keeps your account. It works without signing in and can be used once."
          : "The e-mail with a link to keep your account has not been sent. This can happen when e-mail is not set up for this service. You can always keep your account from this page while you are signed in."}
      </p>
      <AccountDeletionError message={error} />
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void handleCancel()}
          disabled={cancelling}
          data-testid="cancel-account-deletion-button"
          className="flex flex-row gap-2 flex-nowrap"
        >
          {cancelling ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          )}
          Keep my account
        </Button>
      </div>
    </div>
  );
}

export default AccountDeletionPendingPanel;
