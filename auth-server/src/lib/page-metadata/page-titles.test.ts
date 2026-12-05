import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type AppPage, collectAppPages } from "@/lib/app-pages/collect-app-pages";
import { formatPageTitle, PAGE_TITLE_SEPARATOR } from "./format-page-title";
import { buildPageTitleMetadata, pageTitleMetadata } from "./page-title-metadata";
import { PAGE_TITLES, type PageTitleRoute } from "./page-titles";

/** Pages titled elsewhere: the home page (root layout) and the API docs. */
const ROUTES_WITHOUT_A_PAGE_TITLE = new Set<string>(["/", "/docs", "/docs/[slug]"]);

/** Any way a page.tsx can declare its own metadata in the App Router. */
const METADATA_EXPORT_PATTERN = /export\s+(?:const|let|var|async\s+function|function)\s+(?:generateMetadata|metadata)\b/g;

function pageTitleRoutes(): PageTitleRoute[] {
  return Object.keys(PAGE_TITLES) as PageTitleRoute[];
}

describe("formatPageTitle", () => {
  test("puts the page's own title first, then the deployment's friendly name", () => {
    expect(formatPageTitle("Organizations", "Acme Auth")).toBe("Organizations | Acme Auth");
    expect(PAGE_TITLE_SEPARATOR).toBe(" | ");
  });
});

describe("pageTitleMetadata", () => {
  test("sets only the page's fixed title, which no parent title template can extend", () => {
    expect(buildPageTitleMetadata("/orgs/[organization_id]", "Acme Auth")).toEqual({
      title: { absolute: "Organization | Acme Auth" },
    });
    expect(buildPageTitleMetadata("/admin/users/[uid]", "Acme Identity")).toEqual({
      title: { absolute: "User · Admin | Acme Identity" },
    });
  });

  test("takes no arguments, so it cannot read the page's params or search params", () => {
    for (const route of pageTitleRoutes()) {
      expect(pageTitleMetadata(route).length, route).toBe(0);
    }
  });
});

describe("PAGE_TITLES", () => {
  test("titles are fixed text: no placeholders, templates or separators", () => {
    for (const [route, title] of Object.entries(PAGE_TITLES)) {
      expect(title.trim(), route).toBe(title);
      expect(title.length, route).toBeGreaterThan(0);
      // Nothing that looks like a route param, a template slot or an
      // interpolation, and no separator of its own (formatPageTitle adds it).
      expect(title, route).not.toMatch(/[[\]{}$%<>]/);
      expect(title.includes(PAGE_TITLE_SEPARATOR.trim()), route).toBe(false);
    }
  });
});

describe("every page has a fixed tab title", () => {
  const pages: AppPage[] = collectAppPages();
  const titledPages: AppPage[] = pages.filter((page) => !ROUTES_WITHOUT_A_PAGE_TITLE.has(page.route));

  test("PAGE_TITLES lists exactly the pages that exist (minus the home page and the API docs)", () => {
    expect(titledPages.length).toBeGreaterThan(0);
    expect(new Set<string>(pageTitleRoutes())).toEqual(new Set<string>(titledPages.map((page) => page.route)));
  });

  test("each page exports generateMetadata = pageTitleMetadata(<its own route>) and no other metadata", () => {
    for (const page of titledPages) {
      const source: string = readFileSync(page.file, "utf8");
      const expected = `export const generateMetadata = pageTitleMetadata(${JSON.stringify(page.route)});`;
      expect(
        source.includes(expected),
        `${page.route}: add \`${expected}\` to ${page.file} and its title to PAGE_TITLES (src/lib/page-metadata/page-titles.ts)`,
      ).toBe(true);
      // A hand-written generateMetadata could read params or the database
      // outside the page's route guard; tab titles go through PAGE_TITLES.
      expect(source.match(METADATA_EXPORT_PATTERN)?.length, page.route).toBe(1);
    }
  });

  test("the home page keeps the root layout's title", () => {
    const home: AppPage | undefined = pages.find((page) => page.route === "/");
    expect(home).toBeDefined();
    expect(readFileSync(home!.file, "utf8").match(METADATA_EXPORT_PATTERN)).toBeNull();
  });
});
