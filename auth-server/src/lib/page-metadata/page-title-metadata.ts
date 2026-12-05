import "server-only";

import type { Metadata } from "next";
import { connection } from "next/server";
import getAuthServerFriendlyName from "@/lib/config/auth-server-friendly-name";
import { formatPageTitle } from "./format-page-title";
import { PAGE_TITLES, type PageTitleRoute } from "./page-titles";

/** The metadata `pageTitleMetadata(route)` resolves to, given the friendly name. */
export function buildPageTitleMetadata(
  route: PageTitleRoute,
  friendly_name: string,
): Metadata {
  // `absolute`: the title already names the deployment, so a title template a
  // parent layout might add later must not append it a second time.
  return { title: { absolute: formatPageTitle(PAGE_TITLES[route], friendly_name) } };
}

/**
 * `generateMetadata` for the page served at `route`:
 * `export const generateMetadata = pageTitleMetadata("/orgs/[organization_id]");`
 *
 * The returned function takes no arguments, so it cannot read the page's
 * params or search params, and it opens no database handle: it only sets the
 * fixed PAGE_TITLES entry, which is what makes it safe to run outside the
 * page's route guard (see page-titles.ts). Only the friendly name is resolved
 * per request (SCHEMAVAULTS_AUTH_SERVER_FRIENDLY_NAME), after `connection()`
 * so a white-label name is never frozen into a build-time prerender.
 */
export function pageTitleMetadata(route: PageTitleRoute): () => Promise<Metadata> {
  return async function generateMetadata(): Promise<Metadata> {
    await connection();
    return buildPageTitleMetadata(route, getAuthServerFriendlyName());
  };
}

export default pageTitleMetadata;
