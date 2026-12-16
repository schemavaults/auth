/**
 * The browser tab title of every page of the auth server, keyed by the route
 * Next.js serves it at (route groups dropped, dynamic segments left as
 * `[name]`). `pageTitleMetadata()` appends the deployment's friendly name.
 *
 * Titles are fixed strings on purpose. A page's `generateMetadata` runs
 * outside its route guard: Next.js resolves it next to the page, and for
 * HTML-limited bots (link unfurlers) before the response starts. A title made
 * from a route param, a search param or a database lookup would therefore show
 * an organization's, app's, user's or error's details to anyone holding the
 * link, signed in or not, and could echo a crafted query string into the tab.
 * Never interpolate into these; show names on the page itself, behind its
 * guard.
 *
 * Not listed: `/`, which keeps the root layout's title (the bare friendly
 * name), and the `/docs` pages, which `@schemavaults/openapi-docs-ui` titles
 * from the public OpenAPI document. `page-titles.test.ts` checks that every
 * other page.tsx exports `generateMetadata = pageTitleMetadata("<its route>")`.
 */
export const PAGE_TITLES = {
  // The signed-in dashboard: src/app/(client)/(authenticated)/
  "/account": "Account",
  "/account/audit-log": "Account audit log",
  "/account/connected-apps": "Third-party access",
  "/account/deletion": "Delete account",
  "/mfa": "Multi-factor authentication",
  "/orgs": "Organizations",
  "/orgs/new": "New organization",
  "/orgs/[organization_id]": "Organization",
  "/orgs/[organization_id]/audit-log": "Organization audit log",
  "/apps": "Applications",
  "/apps/[client_app_id]": "Application",
  "/apis": "API servers",
  "/apis/[api_server_id]": "API server",
  "/apis/[api_server_id]/jwks-access-keys": "JWKS access keys",

  // Platform administration: src/app/(client)/(authenticated)/admin/
  "/admin": "Admin dashboard",
  "/admin/users": "Users · Admin",
  "/admin/users/[uid]": "User · Admin",
  "/admin/organizations": "Organizations · Admin",
  "/admin/apps": "Client applications · Admin",
  "/admin/apis": "APIs · Admin",
  "/admin/invite_codes": "Invite codes · Admin",
  "/admin/traces": "Server traces · Admin",
  "/admin/errors": "Errors · Admin",
  "/admin/errors/[error_id]": "Error details · Admin",
  "/admin/client-errors": "Client errors · Admin",
  "/admin/client-errors/[client_error_id]": "Client error details · Admin",
  "/admin/settings": "Settings · Admin",

  // Sign-in flows: src/app/(client)/auth/ and the device verification page
  "/auth/login": "Sign in",
  "/auth/register": "Register",
  "/auth/mfa": "Verify it's you",
  "/auth/logout": "Sign out",
  "/auth/reset-password": "Reset password",
  "/auth/verify-email": "Verify your email",
  "/auth/verify-email/required": "Verify your email",
  "/auth/cancel-account-deletion": "Keep your account",
  "/device": "Connect a device",

  // Everything else
  "/help": "Help & FAQ",
  "/close_window": "You can close this window",
  "/error": "Error",
} as const satisfies Record<string, string>;

/** A route listed in PAGE_TITLES. */
export type PageTitleRoute = keyof typeof PAGE_TITLES;
