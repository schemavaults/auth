"use client";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  useToast,
} from "@schemavaults/ui";
import { useMfa } from "@schemavaults/auth-react-provider";
import type { MfaProof } from "@schemavaults/auth-common";
import { Trash2, X } from "lucide-react";
import { type ReactElement, useCallback, useState, useTransition } from "react";
import type { AccountDeletionPreview } from "@/lib/account-deletion/policy";
import {
  buildAccountDeletionMfaProof,
  defaultAccountDeletionMfaMode,
  findTotpFactorId,
  type AccountDeletionMfaMode,
} from "./account-deletion-mfa-proof";
import {
  requestAccountDeletion,
  type AccountDeletionOutcome,
} from "./request-account-deletion";
import { AccountDeletionOrganizationList } from "./AccountDeletionOrganizationList";

/** `DELETE /api/me`'s answer when the account has MFA and no proof was sent. */
const MFA_PROOF_REQUIRED_ERROR = "mfa_proof_required";

/** Where the browser goes once the account is gone: it clears the client's own state and lands on sign-in. */
const SIGNED_OUT_PATH = "/auth/logout";

export interface DeleteAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The address the user types to confirm. */
  account_email: string;
  /** What the account page knew when it rendered; may be stale (the server decides). */
  preview?: AccountDeletionPreview;
}

type FailedOutcome = Extract<AccountDeletionOutcome, { ok: false }>;

export function DeleteAccountDialog({
  open,
  onOpenChange,
  account_email,
  preview,
}: DeleteAccountDialogProps): ReactElement {
  const { toast } = useToast();
  const { status: mfaStatus } = useMfa();
  const [emailInput, setEmailInput] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [mfaModeChoice, setMfaModeChoice] = useState<AccountDeletionMfaMode | null>(null);
  const [totpCode, setTotpCode] = useState<string>("");
  const [recoveryCode, setRecoveryCode] = useState<string>("");
  const [serverAskedForMfa, setServerAskedForMfa] = useState<boolean>(false);
  const [failure, setFailure] = useState<FailedOutcome | null>(null);
  const [deleting, startDeleting] = useTransition();

  const totpFactorId: string | null = findTotpFactorId(mfaStatus?.factors);
  const mfaRequired: boolean = mfaStatus?.enabled === true || serverAskedForMfa;
  const mfaMode: AccountDeletionMfaMode = mfaModeChoice ?? defaultAccountDeletionMfaMode(totpFactorId);
  const mfaProof: MfaProof | null = mfaRequired
    ? buildAccountDeletionMfaProof({
        mode: mfaMode,
        totp_factor_id: totpFactorId,
        totp_code: totpCode,
        recovery_code: recoveryCode,
      })
    : null;
  const emailTyped: boolean =
    emailInput.trim().toLowerCase() === account_email.trim().toLowerCase();
  const canSubmit: boolean =
    emailTyped && password.length > 0 && (!mfaRequired || mfaProof !== null) && !deleting;

  const reset = useCallback((): void => {
    setEmailInput("");
    setPassword("");
    setMfaModeChoice(null);
    setTotpCode("");
    setRecoveryCode("");
    setFailure(null);
  }, []);

  const handleOpenChange = useCallback(
    (next: boolean): void => {
      if (deleting) return;
      if (!next) reset();
      onOpenChange(next);
    },
    [deleting, onOpenChange, reset],
  );

  const handleConfirm = useCallback((): void => {
    if (!canSubmit) return;
    startDeleting(async () => {
      setFailure(null);
      let outcome: AccountDeletionOutcome;
      try {
        outcome = await requestAccountDeletion({
          email_confirmation: emailInput,
          password,
          ...(mfaProof ? { mfa_proof: mfaProof } : {}),
        });
      } catch (e: unknown) {
        console.error("Failed to delete account:", e);
        setFailure({
          ok: false,
          status: 0,
          error: null,
          message: e instanceof Error ? e.message : "An unknown error occurred",
          organizations: [],
        });
        return;
      }
      if (outcome.ok) {
        toast({
          title: "Account deleted",
          description: "Your account was deleted. Signing you out…",
        });
        window.location.assign(SIGNED_OUT_PATH);
        return;
      }
      if (outcome.error === MFA_PROOF_REQUIRED_ERROR) setServerAskedForMfa(true);
      // A wrong password or code is never kept in the form.
      setPassword("");
      setTotpCode("");
      setRecoveryCode("");
      setFailure(outcome);
    });
  }, [canSubmit, emailInput, mfaProof, password, toast]);

  const deletedOrganizations = preview?.organizations_deleted ?? [];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        id="delete-account-dialog-content"
        className="sm:max-w-[480px]"
        data-testid="delete-account-dialog"
      >
        <DialogHeader>
          <DialogTitle>Delete your account</DialogTitle>
          <DialogDescription>
            This permanently deletes your account: your password, sessions,
            MFA factors, connected-app permissions, organization memberships
            and the audit events that are only about you. This cannot be
            undone.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-2">
          {deletedOrganizations.length > 0 ? (
            <AccountDeletionOrganizationList
              title="These organizations have no other members and are deleted with your account, with their apps and APIs:"
              organizations={deletedOrganizations}
              data-testid="delete-account-dialog-organizations-deleted"
            />
          ) : null}

          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              handleConfirm();
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="delete-account-email">
                Type your email address <span className="font-bold">{account_email}</span> to confirm
              </Label>
              <Input
                id="delete-account-email"
                data-testid="delete-account-email-input"
                autoComplete="off"
                placeholder={account_email}
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                disabled={deleting}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="delete-account-password">Current password</Label>
              <Input
                id="delete-account-password"
                data-testid="delete-account-password-input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={deleting}
              />
            </div>
            {mfaRequired ? (
              <div className="flex flex-col gap-2" data-testid="delete-account-mfa-section">
                {mfaMode === "totp" ? (
                  <>
                    <Label htmlFor="delete-account-mfa-code">Authenticator code</Label>
                    <Input
                      id="delete-account-mfa-code"
                      data-testid="delete-account-mfa-code-input"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="123456"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D+/g, ""))}
                      disabled={deleting}
                    />
                  </>
                ) : (
                  <>
                    <Label htmlFor="delete-account-recovery-code">Recovery code</Label>
                    <Input
                      id="delete-account-recovery-code"
                      data-testid="delete-account-recovery-code-input"
                      autoComplete="off"
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value)}
                      disabled={deleting}
                    />
                  </>
                )}
                {totpFactorId ? (
                  <Button
                    type="button"
                    variant="link"
                    className="self-start px-0"
                    data-testid="delete-account-mfa-mode-toggle"
                    onClick={() => setMfaModeChoice(mfaMode === "totp" ? "recovery_code" : "totp")}
                    disabled={deleting}
                  >
                    {mfaMode === "totp" ? "Use a recovery code instead" : "Use your authenticator app instead"}
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Your account has MFA turned on. Enter one of your recovery codes.
                  </span>
                )}
              </div>
            ) : null}
            {/* Lets Enter submit the form; the visible buttons are in the footer. */}
            <button type="submit" hidden disabled={!canSubmit} />
          </form>

          {failure ? (
            <div className="flex flex-col gap-2" data-testid="delete-account-error">
              <p className="text-sm text-destructive">{failure.message}</p>
              {failure.organizations.length > 0 ? (
                <AccountDeletionOrganizationList
                  title="Make someone else an owner of, or remove the other members from:"
                  organizations={failure.organizations}
                  data-testid="delete-account-error-organizations"
                />
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={deleting}
            className="flex flex-row gap-2 flex-nowrap"
          >
            <X className="h-4 w-4" />
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleConfirm}
            disabled={!canSubmit}
            data-testid="delete-account-confirm-button"
            className="flex flex-row gap-2 flex-nowrap"
          >
            <Trash2 className="h-4 w-4" />
            {deleting ? "Deleting…" : "Delete my account"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default DeleteAccountDialog;
