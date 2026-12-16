"use client";

import { type ReactElement, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSWRConfig } from "swr";
import { CheckCircle2, Loader2, Undo2, XCircle } from "lucide-react";
import {
  cn,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@schemavaults/ui";
import { ThemedPageBackground } from "@/components/ThemedPageBackground";
import { useAuthServerFriendlyName } from "@/components/Wordmark";
import { withdrawAccountDeletionWithToken } from "@/components/AccountDeletion";
import { ACCOUNT_DELETION_ERRORS, MY_ACCOUNT_DELETION_ENDPOINT } from "@/lib/account-deletion/types";

type CancelState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "cancelled"; message: string }
  /** `final`: the link itself is no good, so pressing the button again cannot help. */
  | { kind: "error"; message: string; final: boolean };

const MANAGE_HREF = "/account/deletion";

export interface CancelAccountDeletionPageViewProps {
  token: string | null;
}

/**
 * The page the account deletion e-mail's "Keep my account" link opens.
 * Nothing happens until the button is pressed (a GET never changes state);
 * the button posts the token, then the page says whether the account is kept.
 */
export function CancelAccountDeletionPageView({ token }: CancelAccountDeletionPageViewProps): ReactElement {
  const friendlyName: string = useAuthServerFriendlyName();
  const { mutate } = useSWRConfig();
  const outcomeRef = useRef<HTMLParagraphElement>(null);
  const [state, setState] = useState<CancelState>(
    token
      ? { kind: "idle" }
      : { kind: "error", message: "This link is incomplete: it carries no cancellation token.", final: true },
  );

  // Move focus to the outcome once there is one, so it is read out and the
  // (now hidden) button does not leave focus on the page body.
  useEffect((): void => {
    if (state.kind === "cancelled" || (state.kind === "error" && token)) {
      outcomeRef.current?.focus();
    }
  }, [state, token]);

  async function handleConfirm(): Promise<void> {
    if (!token) {
      return;
    }
    setState({ kind: "submitting" });
    const result = await withdrawAccountDeletionWithToken(token);
    if (result.ok) {
      setState({ kind: "cancelled", message: result.message });
      // Signed in in this browser too? Refresh the dashboard's cached status.
      void mutate(MY_ACCOUNT_DELETION_ENDPOINT);
      return;
    }
    setState({
      kind: "error",
      message: result.message,
      final: result.error === ACCOUNT_DELETION_ERRORS.invalid_cancel_token,
    });
  }

  const submitting: boolean = state.kind === "submitting";
  const showButton: boolean = state.kind === "idle" || submitting || (state.kind === "error" && !state.final);

  return (
    <ThemedPageBackground
      className="items-center justify-center flex"
      backgroundClassName="grow min-h-[100dvh] h-full no-scrollbar"
    >
      <Card
        className={cn(
          "w-11/12 xs:w-10/12 sm:w-3/4 md:w-2/3 lg:w-1/2 xl:w-1/3",
          "bg-white",
          "md:shadow-md",
          "md:rounded-lg",
          "p-4",
          "my-16",
        )}
      >
        <CardHeader>
          <CardTitle>Keep your {friendlyName} account</CardTitle>
          <CardDescription>
            {state.kind === "cancelled"
              ? "Your account is no longer scheduled for deletion."
              : state.kind === "error" && state.final
                ? "This link cannot cancel a deletion."
                : "Your account is scheduled for deletion. Press the button below to cancel the deletion and keep it; you do not need to sign in."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center justify-center gap-4 py-6 text-center text-sm">
          {state.kind === "cancelled" && (
            <>
              <CheckCircle2 className="h-10 w-10 text-green-500" aria-hidden="true" />
              <p
                ref={outcomeRef}
                tabIndex={-1}
                role="status"
                className="outline-none"
                data-testid="account-deletion-cancelled-message"
              >
                {state.message} You can keep using your account as before.
              </p>
            </>
          )}
          {state.kind === "error" && (
            <>
              <XCircle className="h-10 w-10 text-destructive" aria-hidden="true" />
              <p
                ref={outcomeRef}
                tabIndex={-1}
                role="alert"
                className="outline-none text-destructive"
                data-testid="account-deletion-cancel-error"
              >
                {state.message}
              </p>
              {state.final && (
                <p className="text-muted-foreground">
                  The link may have been used already, or replaced by a newer e-mail. Sign in to see
                  whether your account is still scheduled for deletion and to keep it.
                </p>
              )}
            </>
          )}
          {showButton && (
            <Button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={submitting}
              data-testid="confirm-cancel-account-deletion-button"
              className="flex flex-row gap-2 flex-nowrap"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Undo2 className="h-4 w-4" aria-hidden="true" />
              )}
              Keep my account
            </Button>
          )}
        </CardContent>
        <CardFooter className="flex flex-row justify-center flex-wrap items-center gap-4 text-sm">
          <Link href={MANAGE_HREF} className="font-semibold underline underline-offset-2">
            {state.kind === "error" && state.final ? "Sign in to manage it" : "Manage your account deletion"}
          </Link>
        </CardFooter>
      </Card>
    </ThemedPageBackground>
  );
}

export default CancelAccountDeletionPageView;
