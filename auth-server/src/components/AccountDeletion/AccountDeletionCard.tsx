"use client";

import { type ReactElement, useEffect, useRef } from "react";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  useToast,
} from "@schemavaults/ui";
import { Info, Loader2, UserX } from "lucide-react";
import { useAuthServerFriendlyName } from "@/components/Wordmark";
import type { AccountDeletionRequestView, AccountDeletionStatus } from "@/lib/account-deletion/types";
import { useAccountDeletionStatus } from "./useAccountDeletionStatus";
import { AccountDeletionImpactSummary } from "./AccountDeletionImpactSummary";
import { AccountDeletionBlockers, hasUnresolvableAccountDeletionBlocker } from "./AccountDeletionBlockers";
import { AccountDeletionPendingPanel } from "./AccountDeletionPendingPanel";
import { ACCOUNT_DELETION_PASSWORD_INPUT_ID, ScheduleAccountDeletionForm } from "./ScheduleAccountDeletionForm";

/** Where focus goes after the card switches between its two states. */
type FocusTarget = "pending-heading" | "password" | null;

export interface AccountDeletionCardProps {
  className?: string;
  /** SSR-preloaded status; without it the card loads `GET /api/me/account-deletion`. */
  preloaded?: AccountDeletionStatus;
}

/**
 * The `/account/deletion` page: what deleting the account deletes, and
 * either the form that schedules the deletion (password + destructive
 * submit; not shown while a blocker the user cannot resolve applies), what
 * stops it, the administrator's "turned off" note, or the
 * pending deletion with "Keep my account" (and what stops the scheduled job
 * from deleting the account, if anything does).
 */
export function AccountDeletionCard({ className, preloaded }: AccountDeletionCardProps): ReactElement {
  const friendlyName: string = useAuthServerFriendlyName();
  const { toast } = useToast();
  const { data: status, error, isLoading, mutate } = useAccountDeletionStatus({ initialData: preloaded });
  const pendingHeadingRef = useRef<HTMLHeadingElement>(null);
  // Set before the mutation that switches the card's state, consumed by the
  // first render that shows the target.
  const focusTargetRef = useRef<FocusTarget>(null);

  useEffect((): void => {
    const target: HTMLElement | null =
      focusTargetRef.current === "pending-heading"
        ? pendingHeadingRef.current
        : focusTargetRef.current === "password"
          ? document.getElementById(ACCOUNT_DELETION_PASSWORD_INPUT_ID)
          : null;
    if (target) {
      target.focus();
      focusTargetRef.current = null;
    }
  });

  async function handleScheduled(request: AccountDeletionRequestView): Promise<void> {
    focusTargetRef.current = "pending-heading";
    if (status) {
      // Shared SWR key: the dashboard banner shows the pending deletion at once.
      await mutate({ ...status, request }, { revalidate: true });
    } else {
      await mutate();
    }
  }

  async function handleCancelled(): Promise<void> {
    focusTargetRef.current = "password";
    if (status) {
      await mutate({ ...status, request: null }, { revalidate: true });
    } else {
      await mutate();
    }
    toast({ title: "Your account is kept", description: "The deletion of your account was cancelled." });
  }

  let content: ReactElement;
  if (!status) {
    content = error ? (
      <div role="alert" className="flex flex-col items-start gap-3 text-sm text-destructive">
        <p>Could not load the deletion status of your account.</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
          Try again
        </Button>
      </div>
    ) : (
      <div className="min-h-16 w-full flex items-center justify-center" aria-busy={isLoading}>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  } else if (status.request) {
    content = (
      <>
        <AccountDeletionBlockers blockers={status.blockers} pending />
        <AccountDeletionPendingPanel
          request={status.request}
          headingRef={pendingHeadingRef}
          onCancelled={handleCancelled}
          onStale={() => mutate()}
        />
      </>
    );
  } else {
    content = (
      <>
        <AccountDeletionImpactSummary impact={status.impact} />
        {status.enabled ? (
          <>
            <AccountDeletionBlockers blockers={status.blockers} />
            {/* A blocker the user can resolve keeps the form, disabled; one they cannot hides it. */}
            {!hasUnresolvableAccountDeletionBlocker(status.blockers) && (
              <ScheduleAccountDeletionForm
                grace_period_days={status.grace_period_days}
                blocked={status.blockers.length > 0}
                onScheduled={handleScheduled}
                onStale={() => mutate()}
              />
            )}
          </>
        ) : (
          <Alert role="status" data-testid="account-deletion-disabled-notice">
            <Info className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>
              The administrator of {friendlyName} has turned off deleting your own account. Contact
              them to have your account deleted.
            </AlertDescription>
          </Alert>
        )}
      </>
    );
  }

  return (
    <Card className={cn("border-destructive/50", className)} data-testid="account-deletion-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <UserX className="h-5 w-5" aria-hidden="true" />
          Delete your account
        </CardTitle>
        <CardDescription>
          Permanently delete your {friendlyName} account and the data it holds here, after a grace
          period during which you can change your mind.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">{content}</CardContent>
    </Card>
  );
}

export default AccountDeletionCard;
