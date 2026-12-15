"use client";

import type { ReactElement } from "react";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@schemavaults/ui";
import { Ban } from "lucide-react";
import type { AccountDeletionBlocker } from "@/lib/account-deletion/types";

function BlockerLine({ blocker }: { blocker: AccountDeletionBlocker }): ReactElement {
  if (blocker.code === "last_administrator") {
    return (
      <li>
        You are the only platform administrator. Another person must be made an administrator
        before your account can be deleted, so that someone can still manage this deployment.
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
}

/** Why the account cannot be deleted yet, and the way out of each. */
export function AccountDeletionBlockers({ blockers }: AccountDeletionBlockersProps): ReactElement | null {
  if (blockers.length === 0) {
    return null;
  }
  return (
    <Alert variant="warning" role="status" data-testid="account-deletion-blockers">
      <Ban className="h-4 w-4" aria-hidden="true" />
      <AlertTitle>Your account cannot be deleted yet</AlertTitle>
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
