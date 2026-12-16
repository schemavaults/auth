"use client";

import type { ReactElement } from "react";
import Link from "next/link";
import { useCurrentUser } from "@schemavaults/auth-react-provider";
import { Banner, Button, cn } from "@schemavaults/ui";
import { UserX } from "lucide-react";
import type { AccountDeletionRequestView } from "@/lib/account-deletion/types";
import { useAccountDeletionStatus } from "./useAccountDeletionStatus";
import { formatDays, useDeletionDate } from "./useDeletionDate";

function BannerText({ request }: { request: AccountDeletionRequestView }): ReactElement {
  const date = useDeletionDate(request.scheduled_for);
  return (
    <p className="break-words">
      <strong>Your account is scheduled for deletion</strong>
      {date.label !== null ? (
        <>
          {" "}
          on or shortly after <time dateTime={date.iso}>{date.label}</time>
          {date.days_remaining !== null && date.days_remaining > 0
            ? ` (${formatDays(date.days_remaining)} left)`
            : ""}
          .
        </>
      ) : (
        "."
      )}{" "}
      You can keep it until then.
    </p>
  );
}

export interface AccountDeletionScheduledBannerProps {
  className?: string;
}

/**
 * Shown on every authenticated dashboard page while the signed-in user's
 * account is scheduled for deletion: says when and links to
 * `/account/deletion`, where they can keep it. Renders nothing without a
 * pending request, for service accounts, and when the lookup fails.
 *
 * A full-width strip like <OrganizationMfaRequirementBanner />, in the
 * theme's destructive colours.
 */
export function AccountDeletionScheduledBanner({
  className,
}: AccountDeletionScheduledBannerProps): ReactElement | null {
  const user = useCurrentUser();
  const { data } = useAccountDeletionStatus({ enabled: !!user && user.service_account !== true });

  const request: AccountDeletionRequestView | null | undefined = data?.request;
  if (!request) {
    return null;
  }

  return (
    <Banner
      variant="destructive"
      icon={<UserX className="h-5 w-5" aria-hidden="true" />}
      data-testid="account-deletion-scheduled-banner"
      className={cn("shrink-0 flex-wrap border-x-0 border-t-0", className)}
      action={
        <Button asChild size="sm" variant="outline">
          <Link href="/account/deletion" data-testid="account-deletion-scheduled-banner-link">
            Review or keep my account
          </Link>
        </Button>
      }
    >
      <BannerText request={request} />
    </Banner>
  );
}

export default AccountDeletionScheduledBanner;
