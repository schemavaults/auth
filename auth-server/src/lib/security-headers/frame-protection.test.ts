import { describe, expect, test } from "bun:test";
// The matcher the Next.js server evaluates `next.config.ts` header `source`s
// with (server/lib/router-utils/filesystem.js `buildCustomRoute`).
import { modifyRouteRegex } from "next/dist/lib/redirect-status";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { buildRewriteRules } from "@/lib/next-config/rewrites";
import {
  buildFrameProtectionHeaderRules,
  FRAME_ANCESTORS_NONE_DIRECTIVE,
  ROUTE_HANDLER_OWNED_CSP_REWRITE_SOURCES,
  ROUTE_HANDLER_OWNED_CSP_SEGMENTS,
  X_FRAME_OPTIONS_DENY,
} from "./frame-protection";

/** The headers `next.config.ts` adds to a request for `pathname`. */
function headersFor(pathname: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const rule of buildFrameProtectionHeaderRules()) {
    const match = getPathMatch(rule.source, {
      strict: true,
      removeUnnamedParams: true,
      regexModifier: (regex: string) => modifyRouteRegex(regex),
    });
    if (match(pathname) !== false) {
      for (const { key, value } of rule.headers) {
        headers[key] = value;
      }
    }
  }
  return headers;
}

const FRAMEABLE_LOOKING_PATHS: readonly string[] = [
  "/",
  "/auth/login",
  "/auth/consent",
  "/auth/verify-email/required",
  "/account/connected-apps",
  "/admin",
  "/admin/",
  "/admin/users/0b6a1c1e-7f0e-4c43-9a4e-6d1b0a6c9f11",
  "/orgs/new",
  "/mfa",
  "/docs",
  "/docs/get-api-openapi-json",
  "/api/openapi.json",
  "/api/oidc/authorize",
  "/.well-known/openid-configuration",
  "/does-not-exist",
  // Only the exact `branding` segment is route-owned.
  "/branding-guidelines",
  "/brandingx/favicon",
  "/admin/branding",
  // Only the exact rewritten `/favicon.ico` path is route-owned.
  "/favicon.png",
  "/favicon.icon",
  "/favicon.ico/extra",
  "/static/favicon.ico",
];

describe("frame protection headers", () => {
  test.each(FRAMEABLE_LOOKING_PATHS)(
    "%s forbids framing with CSP frame-ancestors and X-Frame-Options",
    (pathname) => {
      expect(headersFor(pathname)).toEqual({
        "X-Frame-Options": X_FRAME_OPTIONS_DENY,
        "Content-Security-Policy": FRAME_ANCESTORS_NONE_DIRECTIVE,
      });
    },
  );

  test.each([
    "/branding/favicon",
    "/branding/icon",
    "/branding/opengraph",
    "/branding/",
    // Rewritten onto /branding/favicon.
    "/favicon.ico",
  ])(
    "%s keeps its route handler's own CSP but still gets X-Frame-Options",
    (pathname) => {
      expect(headersFor(pathname)).toEqual({
        "X-Frame-Options": X_FRAME_OPTIONS_DENY,
      });
    },
  );

  test("the directive refuses every framing origin", () => {
    expect(FRAME_ANCESTORS_NONE_DIRECTIVE).toBe("frame-ancestors 'none'");
    expect(X_FRAME_OPTIONS_DENY).toBe("DENY");
  });

  test("route-owned CSP segments are single path segments", () => {
    for (const segment of ROUTE_HANDLER_OWNED_CSP_SEGMENTS) {
      expect(segment).toMatch(/^[a-z0-9-]+$/);
    }
  });

  // A rewrite's response gets the headers of the path the browser asked
  // for: a rewrite onto a route-owned CSP handler must be left out of the
  // CSP rule, or Next.js drops the handler's stricter policy.
  const rewritesOntoRouteOwnedCsp: string[] = buildRewriteRules()
    .filter((rewrite) => ROUTE_HANDLER_OWNED_CSP_SEGMENTS.includes(rewrite.destination.split("/")[1] ?? ""))
    .map((rewrite) => rewrite.source);

  test("every rewrite onto a route-owned CSP handler keeps the handler's CSP", () => {
    expect(rewritesOntoRouteOwnedCsp).toContain("/favicon.ico");
    for (const source of rewritesOntoRouteOwnedCsp) {
      expect(headersFor(source), source).toEqual({ "X-Frame-Options": X_FRAME_OPTIONS_DENY });
    }
  });

  test("only such rewrites are left out of the CSP rule", () => {
    expect([...ROUTE_HANDLER_OWNED_CSP_REWRITE_SOURCES].sort()).toEqual([...rewritesOntoRouteOwnedCsp].sort());
  });

  test("the other rewrites keep the frame-ancestors CSP", () => {
    for (const { source } of buildRewriteRules().filter((r) => !rewritesOntoRouteOwnedCsp.includes(r.source))) {
      expect(headersFor(source)["Content-Security-Policy"], source).toBe(FRAME_ANCESTORS_NONE_DIRECTIVE);
    }
  });
});
