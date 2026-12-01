"use client";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from "@schemavaults/ui";
import { type ReactElement, useTransition } from "react";
import { Ban, Loader2 } from "lucide-react";
import { useSWRConfig } from "swr";
import type { InviteCode } from "@schemavaults/auth-common";
import { clearUseAllInviteCodesCache } from "@/components/InviteCodesTable/useAllInviteCodes";
import {
  describeInviteCodeRevocation,
  sendRevokeInviteCodeRequest,
} from "./revoke-invite-code";

export interface RevokeInviteCodeDialogProps {
  invite_code: InviteCode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Asks a platform administrator to confirm revoking an invite code, then
 * revokes it (`DELETE /api/admin/invite-codes/{invite_code}`) and refreshes
 * the invite code list.
 */
export function RevokeInviteCodeDialog({
  invite_code,
  open,
  onOpenChange,
}: RevokeInviteCodeDialogProps): ReactElement {
  const [revoking, startRevoking] = useTransition();
  const { toast } = useToast();
  const { mutate } = useSWRConfig();

  function handleRevoke(): void {
    startRevoking(async () => {
      try {
        const revocation = await sendRevokeInviteCodeRequest(invite_code);
        toast(describeInviteCodeRevocation(revocation));
        onOpenChange(false);
      } catch (error: unknown) {
        toast({
          variant: "destructive",
          title: "Failed to revoke invite code",
          description:
            error instanceof Error ? error.message : "An unknown error occurred",
        });
      } finally {
        clearUseAllInviteCodesCache(mutate);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={revoking ? undefined : onOpenChange}>
      <DialogContent
        className="sm:max-w-[425px]"
        data-testid="revoke-invite-code-dialog"
      >
        <DialogHeader>
          <DialogTitle>Revoke invite code</DialogTitle>
          <DialogDescription>
            Nobody will be able to register with{" "}
            <span className="font-mono font-semibold break-all">
              {invite_code}
            </span>{" "}
            any more. Accounts that already registered with it are not
            affected and still count as its uses. A revoked invite code
            cannot be restored.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={revoking}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleRevoke}
            disabled={revoking}
            data-testid="confirm-revoke-invite-code-button"
          >
            {revoking ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Ban className="h-4 w-4 mr-2" />
            )}
            Revoke Invite Code
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default RevokeInviteCodeDialog;
