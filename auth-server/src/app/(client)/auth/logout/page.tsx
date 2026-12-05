import "server-only";
import type { ReactElement } from "react";
import type { ServerRuntime } from "next";
import { pageTitleMetadata } from "@/lib/page-metadata";
import LogoutPageView from "./LogoutPageView";

export const generateMetadata = pageTitleMetadata("/auth/logout");

// A server page so it can export generateMetadata (a "use client" page
// cannot); LogoutPageView signs the user out in the browser.
export default function LogoutPage(): ReactElement {
  return <LogoutPageView />;
}

export const runtime: ServerRuntime = "nodejs";
