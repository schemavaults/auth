import type { ReactElement } from "react";
import Link from "next/link";
import type { AccountDeletionOrganization } from "@/lib/account-deletion/policy";

export interface AccountDeletionOrganizationListProps {
  title: string;
  organizations: readonly AccountDeletionOrganization[];
  "data-testid"?: string;
}

/** A titled list of organizations, each linking to its page. */
export function AccountDeletionOrganizationList({
  title,
  organizations,
  "data-testid": testId,
}: AccountDeletionOrganizationListProps): ReactElement {
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <span className="text-sm">{title}</span>
      <ul className="list-disc pl-5 text-sm">
        {organizations.map((organization) => (
          <li key={organization.organization_id} data-organization-id={organization.organization_id}>
            <Link
              href={`/orgs/${encodeURIComponent(organization.organization_id)}`}
              className="underline underline-offset-2"
            >
              {organization.name}
            </Link>{" "}
            <span className="text-muted-foreground">({organization.organization_id})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default AccountDeletionOrganizationList;
