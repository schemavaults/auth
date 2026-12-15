"use client";

import type { ReactElement } from "react";
import { Alert, AlertDescription } from "@schemavaults/ui";
import { AlertCircle } from "lucide-react";

/** The inline error of the schedule and keep actions (the endpoint's `message`). */
export function AccountDeletionError({ message }: { message: string | null }): ReactElement | null {
  if (!message) {
    return null;
  }
  return (
    <Alert variant="destructive" data-testid="account-deletion-error">
      <AlertCircle className="h-4 w-4" aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export default AccountDeletionError;
