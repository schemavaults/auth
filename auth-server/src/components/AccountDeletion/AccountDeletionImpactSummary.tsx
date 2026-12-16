"use client";

import type { ReactElement } from "react";
import Link from "next/link";
import { useAuthServerFriendlyName } from "@/components/Wordmark";
import type { AccountDeletionImpact } from "@/lib/account-deletion/types";

function count(n: number, singular: string, plural: string = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

export interface AccountDeletionImpactSummaryProps {
  impact: AccountDeletionImpact;
}

/** What deleting the account deletes, from the status endpoint's `impact`. */
export function AccountDeletionImpactSummary({ impact }: AccountDeletionImpactSummaryProps): ReactElement {
  const friendlyName: string = useAuthServerFriendlyName();
  const ownedResources: string[] = [
    impact.owned_apps_deleted > 0 ? count(impact.owned_apps_deleted, "application") : null,
    impact.owned_api_servers_deleted > 0 ? count(impact.owned_api_servers_deleted, "API server") : null,
  ].filter((item): item is string => item !== null);

  return (
    <section aria-labelledby="account-deletion-impact-heading" className="flex flex-col gap-2 text-sm">
      <h3 id="account-deletion-impact-heading" className="font-semibold">
        What gets deleted
      </h3>
      <ul className="list-disc pl-5 flex flex-col gap-1">
        <li>Your profile and your sign-in credentials: password, MFA factors, passkeys and recovery codes.</li>
        <li>Third-party access: the applications you authorized, your consents, sessions and tokens.</li>
        {impact.organization_memberships_removed > 0 && (
          <li>
            Your membership of {count(impact.organization_memberships_removed, "organization")}. The
            organizations themselves and their other members are not affected.
          </li>
        )}
        {impact.organizations_deleted.length > 0 && (
          <li>
            {impact.organizations_deleted.length === 1
              ? "The organization you are the only member of, with its applications and API servers:"
              : `The ${impact.organizations_deleted.length} organizations you are the only member of, with their applications and API servers:`}{" "}
            {impact.organizations_deleted.map((organization, index) => (
              <span key={organization.organization_id}>
                {index > 0 && ", "}
                <Link
                  href={`/orgs/${encodeURIComponent(organization.organization_id)}`}
                  className="font-medium underline underline-offset-2 break-words"
                >
                  {organization.organization_name}
                </Link>
              </span>
            ))}
            .
          </li>
        )}
        {ownedResources.length > 0 && (
          <li>The {ownedResources.join(" and ")} you own yourself (not through an organization).</li>
        )}
      </ul>
      <p className="text-muted-foreground">
        Applications you signed in to with your {friendlyName} account keep their own copies of your
        data; ask them directly to delete it. Your user ID is kept, without any personal data, so that
        it can never be assigned to another account.
      </p>
    </section>
  );
}

export default AccountDeletionImpactSummary;
