import { readdirSync } from "node:fs";
import path from "node:path";

/** The auth server's App Router directory, src/app. */
export const APP_DIR: string = path.resolve(import.meta.dir, "../../app");

export interface AppPage {
  /** URL path, route groups dropped, dynamic segments left as `[name]`. */
  route: string;
  /** Route groups the page sits in, e.g. `(authenticated)`. */
  groups: string[];
  /** Absolute path of the page.tsx. */
  file: string;
}

/**
 * Every page.tsx under src/app, as the URL path Next.js serves it at. For the
 * unit tests that keep per-page policies (crawler rules, tab titles) in step
 * with the pages that exist.
 */
export function collectAppPages(dir: string = APP_DIR, segments: string[] = [], groups: string[] = []): AppPage[] {
  const pages: AppPage[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === "page.tsx") {
      pages.push({ route: `/${segments.join("/")}`, groups, file: path.join(dir, entry.name) });
    } else if (entry.isDirectory() && !entry.name.startsWith("_")) {
      const child = path.join(dir, entry.name);
      if (entry.name.startsWith("(") && entry.name.endsWith(")")) {
        pages.push(...collectAppPages(child, segments, [...groups, entry.name]));
      } else {
        pages.push(...collectAppPages(child, [...segments, entry.name], groups));
      }
    }
  }
  return pages;
}

export default collectAppPages;
