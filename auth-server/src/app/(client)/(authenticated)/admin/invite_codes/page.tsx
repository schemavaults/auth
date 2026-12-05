import "server-only";

import InviteCodesPageView from "./invite_codes_page_view";
import type { ReactElement } from "react";
import {
  type IProtectedAdminServerComponentPageProps,
  withAdminServerComponentRouteGuard,
} from "@/lib/withAdminRouteGuard";
import { UserRegistry } from "@/lib/auth-db/users/user-registry";
import type { InviteCodeRecord } from "@schemavaults/auth-common";
import type { ServerRuntime } from "next";
import { connection } from "next/server";
import { pageTitleMetadata } from "@/lib/page-metadata";

export const generateMetadata = pageTitleMetadata("/admin/invite_codes");

async function PreloadedInviteCodesPage({
  user,
  dbh
}: IProtectedAdminServerComponentPageProps): Promise<ReactElement> {
  if (!user.admin) {
    throw new Error(
      "Expected user to have been asserted to be an admin by this point!",
    );
  }

  const registry = new UserRegistry(dbh.db);

  let invite_codes: readonly InviteCodeRecord[]
  try {
    invite_codes = await registry.listAllInviteCodes();
  } catch (e: unknown) {
    console.error("Error listing invite codes:", e)
   throw new Error("Error listing invite codes in server component!", { cause: e })
  }

  return <InviteCodesPageView preloaded={invite_codes} />;
}

export default async function InviteCodesServerComponent(): Promise<ReactElement> {
  await connection();
  return await withAdminServerComponentRouteGuard(PreloadedInviteCodesPage, { next_href: "/admin/invite_codes" });
}

export const runtime: ServerRuntime = "nodejs";
