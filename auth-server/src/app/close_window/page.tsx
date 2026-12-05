import "server-only";
import type { ReactElement } from "react";
import type { ServerRuntime } from "next";
import { pageTitleMetadata } from "@/lib/page-metadata";
import CloseWindowPageView from "./CloseWindowPageView";

export const generateMetadata = pageTitleMetadata("/close_window");

// Where a sign-in handed off to a CLI or native app ends: the view tells the
// user it worked and closes the window. A server page so it can export
// generateMetadata (a "use client" page cannot).
export default function CloseWindowPage(): ReactElement {
  return <CloseWindowPageView />;
}

export const runtime: ServerRuntime = "nodejs";
