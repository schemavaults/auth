"use client";

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@schemavaults/ui";
import { AlertTriangle, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactElement, useCallback, useState } from "react";
import type { AccountDeletionPreview } from "@/lib/account-deletion/policy";
import { AccountDeletionOrganizationList } from "./AccountDeletionOrganizationList";
import { DeleteAccountDialog } from "./DeleteAccountDialog";

export interface DeleteAccountCardProps {
  className?: string;
  /** The signed-in user's email address, typed to confirm. */
  account_email: string | null;
  /**
   * What deleting the account would do, computed by the account page on
   * the server. Absent when it could not be loaded; the endpoint still
   * applies the same rules.
   */
  preview?: AccountDeletionPreview;
}

/** The account page's "danger zone": deleting the signed-in user's own account. */
export function DeleteAccountCard({
  className,
  account_email,
  preview,
}: DeleteAccountCardProps): ReactElement {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);

  const blocked: boolean = preview !== undefined && !preview.allowed;

  const handleOpenChange = useCallback(
    (open: boolean): void => {
      setDialogOpen(open);
      // Re-render the page so the preview reflects memberships changed
      // since it loaded (the endpoint decides either way).
      if (open) router.refresh();
    },
    [router],
  );

  return (
    <Card className={["border-destructive/50", className].filter(Boolean).join(" ")} data-testid="delete-account-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <AlertTriangle className="h-5 w-5" />
          Delete account
        </CardTitle>
        <CardDescription>
          Permanently delete your account and sign out everywhere. This
          cannot be undone.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {preview && preview.organizations_deleted.length > 0 ? (
          <AccountDeletionOrganizationList
            title="Deleted with your account (you are their only member):"
            organizations={preview.organizations_deleted}
            data-testid="delete-account-organizations-deleted"
          />
        ) : null}
        {preview && preview.organizations_blocking.length > 0 ? (
          <AccountDeletionOrganizationList
            title="You are the only owner of these organizations, which have other members. Make someone else an owner, or remove the other members, before deleting your account:"
            organizations={preview.organizations_blocking}
            data-testid="delete-account-organizations-blocking"
          />
        ) : null}
        {preview?.last_platform_administrator ? (
          <p className="text-sm" data-testid="delete-account-last-administrator">
            You are the last administrator of this server. Make another
            user an administrator before deleting your account.
          </p>
        ) : null}
        {!preview ? (
          <p className="text-sm text-muted-foreground">
            Organizations where you are the only member are deleted with
            your account. You cannot delete your account while you are the
            only owner of an organization that has other members.
          </p>
        ) : null}
      </CardContent>
      <CardFooter>
        <Button
          type="button"
          variant="destructive"
          disabled={blocked || !account_email}
          onClick={() => handleOpenChange(true)}
          id="open-delete-account-dialog-button"
          data-testid="open-delete-account-dialog-button"
          className="flex flex-row gap-2 flex-nowrap"
        >
          <Trash2 className="h-4 w-4" />
          Delete my account
        </Button>
      </CardFooter>
      {account_email ? (
        <DeleteAccountDialog
          open={dialogOpen}
          onOpenChange={handleOpenChange}
          account_email={account_email}
          preview={preview}
        />
      ) : null}
    </Card>
  );
}

export default DeleteAccountCard;
