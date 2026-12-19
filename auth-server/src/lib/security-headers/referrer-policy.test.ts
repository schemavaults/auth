import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
// The matcher the Next.js server evaluates `next.config.ts` header `source`s
// with (server/lib/router-utils/filesystem.js `buildCustomRoute`).
import { modifyRouteRegex } from "next/dist/lib/redirect-status";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import {
  buildFrameProtectionHeaderRules,
  FRAME_ANCESTORS_NONE_DIRECTIVE,
  type NextConfigHeaderRule,
  X_FRAME_OPTIONS_DENY,
} from "./frame-protection";
import { buildReferrerPolicyHeaderRules, REFERRER_POLICY_NO_REFERRER } from "./referrer-policy";

/** The headers `rules` add to a request for `pathname`. */
function headersFor(rules: NextConfigHeaderRule[], pathname: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const rule of rules) {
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

/** Every `headers()` rule of `next.config.ts`, in its order. */
function nextConfigHeaderRules(): NextConfigHeaderRule[] {
  return [...buildFrameProtectionHeaderRules(), ...buildReferrerPolicyHeaderRules()];
}

const PATHS: readonly string[] = [
  "/",
  // Pages that carry a secret or flow parameters in their query string.
  "/auth/cancel-account-deletion",
  "/auth/login",
  "/auth/register",
  "/auth/consent",
  "/auth/verify-email/required",
  "/device",
  // Signed-in pages and the redirects to sign in.
  "/account/deletion",
  "/account/connected-apps",
  "/admin",
  "/admin/users/0b6a1c1e-7f0e-4c43-9a4e-6d1b0a6c9f11",
  "/orgs/new",
  "/docs",
  "/docs/get-api-openapi-json",
  // The API and the rewritten well-known paths.
  "/api/openapi.json",
  "/api/oidc/authorize",
  "/api/me/account-deletion",
  "/.well-known/openid-configuration",
  "/does-not-exist",
  // Route handlers that set their own CSP still get the referrer policy.
  "/branding/favicon",
  "/branding/opengraph",
  "/favicon.ico",
];

/** Paths whose route handler sends its own CSP (`/favicon.ico` is rewritten onto one). */
const ROUTE_OWNED_CSP_PATHS: readonly string[] = ["/branding/favicon", "/branding/icon", "/branding/opengraph", "/favicon.ico"];

/** The `src/` tree's non-test source files, relative to `src/`. */
function sourceFiles(): { path: string; text: string }[] {
  const src: string = join(import.meta.dir, "..", "..");
  return readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.(ts|tsx)$/.test(path) && !/\.test\.(ts|tsx)$/.test(path))
    .map((path) => ({ path, text: readFileSync(join(src, path), "utf8") }));
}

describe("referrer policy header", () => {
  test.each(PATHS)("%s sends no Referer", (pathname) => {
    expect(headersFor(buildReferrerPolicyHeaderRules(), pathname)).toEqual({
      "Referrer-Policy": REFERRER_POLICY_NO_REFERRER,
    });
  });

  test.each(PATHS.filter((pathname) => !ROUTE_OWNED_CSP_PATHS.includes(pathname)))(
    "%s gets the referrer policy next to the frame protection headers",
    (pathname) => {
      expect(headersFor(nextConfigHeaderRules(), pathname)).toEqual({
        "X-Frame-Options": X_FRAME_OPTIONS_DENY,
        "Content-Security-Policy": FRAME_ANCESTORS_NONE_DIRECTIVE,
        "Referrer-Policy": REFERRER_POLICY_NO_REFERRER,
      });
    },
  );

  test.each(ROUTE_OWNED_CSP_PATHS)(
    "%s keeps its route handler's own CSP and gets the referrer policy",
    (pathname) => {
      expect(headersFor(nextConfigHeaderRules(), pathname)).toEqual({
        "X-Frame-Options": X_FRAME_OPTIONS_DENY,
        "Referrer-Policy": REFERRER_POLICY_NO_REFERRER,
      });
    },
  );

  test("the policy sends no Referer at all", () => {
    expect(REFERRER_POLICY_NO_REFERRER).toBe("no-referrer");
  });

  test("no route handler or API middleware sets a Referrer-Policy of its own", () => {
    // Next.js drops a header a route handler sets when `next.config.ts`
    // already set it, so a route's own policy would silently not apply.
    const module_path: string = relative(join(import.meta.dir, "..", ".."), join(import.meta.dir, "referrer-policy.ts"));
    const offenders: string[] = sourceFiles()
      .filter(({ path }) => path !== module_path)
      .filter(({ text }) => /["'`]referrer-policy["'`]/i.test(text))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
  });
});
