/**
 * The `rewrites()` of `next.config.ts`, in a module of their own so that
 * tests can check them against the header rules: header rules match the
 * path the browser asked for, before any rewrite (see
 * `ROUTE_HANDLER_OWNED_CSP_REWRITE_SOURCES` in
 * `src/lib/security-headers/frame-protection.ts`). This module imports
 * nothing so that `next.config.ts` can load it.
 */

/** Structural copy of Next.js's `Rewrite` rule type (`next.config.ts` `rewrites()`). */
export interface NextConfigRewriteRule {
  source: string;
  destination: string;
}

export function buildRewriteRules(): NextConfigRewriteRule[] {
  return [
    // Browsers and crawlers that ignore the <link rel="icon"> tag request
    // /favicon.ico directly; serve the white-label branding favicon there.
    {
      source: "/favicon.ico",
      destination: "/branding/favicon",
    },
    // OIDC Discovery 1.0 §4: relying parties resolve provider metadata
    // at the spec-fixed well-known path. A rewrite (rather than an app
    // route in a dotted `.well-known` directory) keeps the route
    // handler in the ordinary /api/oidc tree.
    {
      source: "/.well-known/openid-configuration",
      destination: "/api/oidc/openid-configuration",
    },
    // RFC 8414 §3: plain OAuth 2.0 clients (e.g. MCP clients, which
    // never speak OIDC) resolve authorization-server metadata at this
    // well-known path instead. OpenID Provider Metadata is a superset
    // of RFC 8414 metadata (§2 / OIDC Discovery §3), so the same
    // document serves both.
    {
      source: "/.well-known/oauth-authorization-server",
      destination: "/api/oidc/openid-configuration",
    },
  ];
}
