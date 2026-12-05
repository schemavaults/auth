import { describe, expect, test } from "bun:test";
import type { MetadataRoute } from "next";
import { type AppPage, collectAppPages } from "@/lib/app-pages/collect-app-pages";
import {
  buildAuthServerRobots,
  buildAuthServerSitemap,
  CRAWLER_DISALLOWED_PATH_PREFIXES,
  PUBLIC_PAGE_PATHS,
} from "./crawler-policy";

const AUTH_SERVER_URL = "https://auth.example.com";

const productionRobots: MetadataRoute.Robots = buildAuthServerRobots({
  auth_server_url: AUTH_SERVER_URL,
  environment: "production",
});

function asList(value: string | string[] | undefined): string[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/**
 * Whether the robots rules let a crawler fetch `pathAndQuery` (RFC 9309
 * §2.2.2: the longest matching path prefix wins, Allow on a tie).
 */
function isCrawlable(robots: MetadataRoute.Robots, pathAndQuery: string): boolean {
  const rules = Array.isArray(robots.rules) ? robots.rules : [robots.rules];
  let longestAllow = -1;
  let longestDisallow = -1;
  for (const rule of rules) {
    for (const prefix of asList(rule.allow)) {
      if (pathAndQuery.startsWith(prefix)) longestAllow = Math.max(longestAllow, prefix.length);
    }
    for (const prefix of asList(rule.disallow)) {
      if (pathAndQuery.startsWith(prefix)) longestDisallow = Math.max(longestDisallow, prefix.length);
    }
  }
  return longestAllow >= longestDisallow;
}

describe("buildAuthServerSitemap", () => {
  test("lists each path as an absolute URL on the deployment's own origin", () => {
    expect(
      buildAuthServerSitemap({ auth_server_url: "https://id.acme.test", paths: ["/", "/docs/get-api-health"] }),
    ).toEqual([{ url: "https://id.acme.test/" }, { url: "https://id.acme.test/docs/get-api-health" }]);
  });
});

describe("buildAuthServerRobots", () => {
  test("production allows crawling, minus the private prefixes, and links the sitemap", () => {
    expect(productionRobots).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: [...CRAWLER_DISALLOWED_PATH_PREFIXES] },
      sitemap: "https://auth.example.com/sitemap.xml",
    });
  });

  test("every other environment keeps crawlers out entirely", () => {
    for (const environment of ["development", "staging", "test"] as const) {
      const robots = buildAuthServerRobots({ auth_server_url: AUTH_SERVER_URL, environment });
      expect(robots, environment).toEqual({ rules: { userAgent: "*", disallow: "/" } });
      expect(isCrawlable(robots, "/"), environment).toBe(false);
    }
  });
});

describe("the crawler policy matches the app's pages", () => {
  const pages: AppPage[] = collectAppPages();

  test("every public page exists and is crawlable in production", () => {
    const routes = new Set(pages.map((page) => page.route));
    for (const publicPath of PUBLIC_PAGE_PATHS) {
      expect(routes.has(publicPath), `${publicPath} has a page.tsx`).toBe(true);
      expect(isCrawlable(productionRobots, publicPath), publicPath).toBe(true);
    }
  });

  test("every page is listed in the sitemap or disallowed in production", () => {
    // Dynamic routes whose URLs src/app/sitemap.ts enumerates itself.
    const generatedRoutes = new Set<string>(["/docs/[slug]"]);
    const listedRoutes = new Set<string>(PUBLIC_PAGE_PATHS);
    for (const page of pages) {
      const classified: boolean =
        listedRoutes.has(page.route) ||
        generatedRoutes.has(page.route) ||
        !isCrawlable(productionRobots, page.route);
      expect(
        classified,
        `${page.route}: add it to PUBLIC_PAGE_PATHS or CRAWLER_DISALLOWED_PATH_PREFIXES in crawler-policy.ts (see the crawler-policy skill)`,
      ).toBe(true);
    }
  });

  test("every signed-in dashboard page is disallowed in production", () => {
    const dashboardPages = pages.filter((page) => page.groups.includes("(authenticated)"));
    expect(dashboardPages.length).toBeGreaterThan(0);
    for (const page of dashboardPages) {
      expect(isCrawlable(productionRobots, page.route), page.route).toBe(false);
    }
  });

  test("login and register links carrying a client app's authorization request are disallowed", () => {
    expect(isCrawlable(productionRobots, "/auth/login?app_id=acme&redirect_uri=https%3A%2F%2Facme.test")).toBe(false);
    expect(isCrawlable(productionRobots, "/auth/register?app_id=acme")).toBe(false);
    expect(isCrawlable(productionRobots, "/api/openapi.json")).toBe(false);
    expect(isCrawlable(productionRobots, "/branding/opengraph-image?v=abc")).toBe(true);
  });
});
