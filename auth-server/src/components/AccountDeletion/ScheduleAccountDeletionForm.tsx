"use client";

import { type FormEvent, type ReactElement, type RefObject, useState } from "react";
import { Button, Label, PasswordInput } from "@schemavaults/ui";
import { Loader2, Trash2 } from "lucide-react";
import { ACCOUNT_DELETION_ERRORS, type AccountDeletionRequestView } from "@/lib/account-deletion/types";
import { requestAccountDeletion } from "./account-deletion-requests";
import { AccountDeletionError } from "./AccountDeletionError";
import { formatDays } from "./useDeletionDate";

export interface ScheduleAccountDeletionFormProps {
  grace_period_days: number;
  /** Something stops the deletion: the form stays visible but cannot be submitted. */
  blocked: boolean;
  /** The password input, so the card can focus it after a cancellation. */
  passwordInputRef?: RefObject<HTMLInputElement | null>;
  onScheduled: (request: AccountDeletionRequestView) => Promise<void> | void;
  /** The server's view changed under us (already scheduled, new blockers): reload the status. */
  onStale: () => Promise<unknown> | void;
}

/**
 * Password confirmation + destructive submit. Submitting sends the request
 * directly: the password, the e-mailed cancellation link and the grace
 * period are the confirmation.
 */
export function ScheduleAccountDeletionForm({
  grace_period_days,
  blocked,
  passwordInputRef,
  onScheduled,
  onStale,
}: ScheduleAccountDeletionFormProps): ReactElement {
  const [password, setPassword] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting || blocked || password.length === 0) {
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await requestAccountDeletion(password);
    if (result.ok) {
      setPassword("");
      setSubmitting(false);
      await onScheduled(result.data);
      return;
    }
    setSubmitting(false);
    setError(result.message);
    if (
      result.error === ACCOUNT_DELETION_ERRORS.already_scheduled ||
      result.error === ACCOUNT_DELETION_ERRORS.blocked ||
      result.error === ACCOUNT_DELETION_ERRORS.disabled
    ) {
      await onStale();
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-3">
      <p className="text-sm">
        Your account is deleted {formatDays(grace_period_days)} after you confirm. Until then it keeps
        working, and you can keep it from this page or with the link in the e-mail we send you.
      </p>
      <div className="flex flex-col gap-2">
        <Label htmlFor="account-deletion-password">Confirm with your password</Label>
        <PasswordInput
          id="account-deletion-password"
          ref={passwordInputRef}
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={blocked}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? "account-deletion-form-error" : undefined}
          data-testid="account-deletion-password-input"
        />
      </div>
      <div id="account-deletion-form-error">
        <AccountDeletionError message={error} />
      </div>
      <div>
        <Button
          type="submit"
          variant="destructive"
          disabled={blocked || submitting || password.length === 0}
          data-testid="schedule-account-deletion-button"
          className="flex flex-row gap-2 flex-nowrap"
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          )}
          Delete my account
        </Button>
      </div>
    </form>
  );
}

export default ScheduleAccountDeletionForm;
