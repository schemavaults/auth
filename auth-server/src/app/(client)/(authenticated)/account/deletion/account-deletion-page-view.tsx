"use client";

import type { ReactElement } from "react";
import PageContainer from "@/components/PageContainer";
import { AccountDeletionCard } from "@/components/AccountDeletion";
import type { AccountDeletionStatus } from "@/lib/account-deletion/types";

export interface AccountDeletionPageViewProps {
  preloaded?: AccountDeletionStatus;
}

export default function AccountDeletionPageView({
  preloaded,
}: AccountDeletionPageViewProps): ReactElement {
  return (
    <PageContainer>
      <AccountDeletionCard className="grow" preloaded={preloaded} />
    </PageContainer>
  );
}
