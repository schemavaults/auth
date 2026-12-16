import "server-only";
import type { ReactElement } from "react";
import type { ServerRuntime } from "next/types";
import CancelAccountDeletionPageView from "./CancelAccountDeletionPageView";
import { connection } from "next/server";
import { pageTitleMetadata } from "@/lib/page-metadata";

export const generateMetadata = pageTitleMetadata("/auth/cancel-account-deletion");

/**
 * The e-mail's "Keep my account" link. Opening it changes nothing (mail
 * scanners prefetch links): the page only shows a button that posts the
 * token to `POST /api/auth/account-deletion/cancel`.
 */
export default async function CancelAccountDeletionPage(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}): Promise<ReactElement> {
  await connection();

  const searchParams = await props.searchParams;

  const token: string | null =
    typeof searchParams.token === "string" && searchParams.token.length > 0
      ? searchParams.token
      : null;

  return <CancelAccountDeletionPageView token={token} />;
}

export const runtime: ServerRuntime = "nodejs";
