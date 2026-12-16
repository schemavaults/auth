import "server-only";
import type { ReactElement } from "react";

import AccountDeletionPageView from "./account-deletion-page-view";
import {
  type IProtectedAuthenticatedServerComponentPageProps,
  withAuthenticatedServerComponentRouteGuard,
} from "@/lib/withAuthenticatedRouteGuard";
import type { AccountDeletionStatus } from "@/lib/account-deletion/types";
import loadAccountDeletionStatus from "@/lib/account-deletion/load-account-deletion-status";
import reportServerException from "@/lib/reportServerException";
import { connection } from "next/server";
import type { ServerRuntime } from "next";
import { pageTitleMetadata } from "@/lib/page-metadata";

export const generateMetadata = pageTitleMetadata("/account/deletion");

async function AccountDeletionPageServerComponent(
  { user, dbh, redis }: IProtectedAuthenticatedServerComponentPageProps,
): Promise<ReactElement> {
  if (!user) {
    // allow typescript to see that user data is set
    throw new Error(
      "This should be unreachable code-- redirectWithError seems to not have worked!",
    );
  }

  // On preload failure the card loads GET /api/me/account-deletion client-side.
  let preloaded: AccountDeletionStatus | undefined;
  try {
    preloaded = await loadAccountDeletionStatus(dbh.db, user.uid, redis.client);
  } catch (e: unknown) {
    console.error("Failed to preload the account deletion status:", e);
    await reportServerException(e, {
      op_name: "AccountDeletionPage.preloadAccountDeletionStatus",
      route: "/account/deletion",
      uid: user.uid,
      context: { nonFatal: true },
    });
  }

  return <AccountDeletionPageView preloaded={preloaded} />;
}

export default async function AccountDeletionPage(): Promise<ReactElement> {
  await connection();
  return await withAuthenticatedServerComponentRouteGuard(
    AccountDeletionPageServerComponent,
    { next_href: "/account/deletion" },
  );
}

export const runtime: ServerRuntime = "nodejs";
