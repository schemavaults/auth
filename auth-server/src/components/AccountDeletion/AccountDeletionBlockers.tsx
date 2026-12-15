"use client";

import type { ReactElement } from "react";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@schemavaults/ui";
import { Ban } from "lucide-react";
import type { AccountDeletionBlocker } from "@/lib/account-deletion/types";

function BlockerLine({ blocker }: { blocker: AccountDeletionBlocker }): ReactElement {
  if (blocker.code === "administrator") {
    return (
      <li>
        You are a platform administrator. Administrators cannot delete their own account: ask
        another administrator to delete it for you.
      </li>
    );
  }
  return (
    <li>
      You are the only owner of{" "}
      {blocker.organizations.length === 1 ? "an organization" : "organizations"} that other people
      are members of. For each one, make another member an owner, or delete the organization:
      <ul className="list-disc pl-5 mt-1">
        {blocker.organizations.map((organization) => (
          <li key={organization.organization_id}>
            <Link
              href={`/orgs/${encodeURIComponent(organization.organization_id)}`}
              className="font-medium underline underline-offset-2 break-words"
            >
              {organization.organization_name}
            </Link>
          </li>
        ))}
      </ul>
    </li>
  );
}

export interface AccountDeletionBlockersProps {
  blockers: readonly AccountDeletionBlocker[];
  /**
   * The deletion is already scheduled: the scheduled job skips the account
   * (the request stays pending) while a blocker applies.
   */
  pending?: boolean;
}

/**
 * Whether a blocker the user cannot resolve themselves applies: nothing in
 * the product removes the administrator flag, so an administrator's account
 * is deleted by another administrator, never through this page. The other
 * blockers can be resolved (e.g. by handing over an organization).
 */
export function hasUnresolvableAccountDeletionBlocker(blockers: readonly AccountDeletionBlocker[]): boolean {
  return blockers.some((blocker) => blocker.code === "administrator");
}

function blockersTitle(blockers: readonly AccountDeletionBlocker[], pending: boolean): string {
  if (pending) {
    return "Your account will not be deleted while this applies";
  }
  if (hasUnresolvableAccountDeletionBlocker(blockers)) {
    return "You cannot delete this account yourself";
  }
  return "Your account cannot be deleted yet";
}

/** Why the account cannot be deleted, and the way out of each. */
export function AccountDeletionBlockers({
  blockers,
  pending = false,
}: AccountDeletionBlockersProps): ReactElement | null {
  if (blockers.length === 0) {
    return null;
  }
  return (
    <Alert variant="warning" role="status" data-testid="account-deletion-blockers">
      <Ban className="h-4 w-4" aria-hidden="true" />
      <AlertTitle>{blockersTitle(blockers, pending)}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-5 flex flex-col gap-2">
          {blockers.map((blocker) => (
            <BlockerLine key={blocker.code} blocker={blocker} />
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

export default AccountDeletionBlockers;
