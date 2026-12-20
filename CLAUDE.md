# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is the **SchemaVaults Auth Platform** monorepo - an authentication/authorization server built with Next.js 16 and React 19. It uses Turborepo with Bun workspaces for package management.

## Commands

### Development
```bash
bun install                              # Install all dependencies
bun run dev --filter @schemavaults/auth-server  # Run auth-server dev (port 6767)
bun run dev:server                       # Shortcut for the above
bun run dev:migrate                      # Run database migrations for dev auth-server
```

### Building
```bash
bun run build                            # Build all packages
bun run build:server                     # Build just auth-server
bun run build:packages                   # Build all auth packages in the packages/ directory
```

Published packages must load in plain Node.js, not only through bundlers / Bun (issue #299). Every package's
`tsconfig.json` sets `"tsc-alias": { "resolveFullPaths": true }`, so `tsc-alias` rewrites the extensionless
relative imports `tsc` emits (`./foo`, `./dir`) into file names (`./foo.js`, `./dir/index.js`) in `dist/**/*.js`
and `.d.ts`; keep it in any new package. Import a subpath of a package that has no `exports` map by its file name
(`crypto-js/sha256.js`), and keep `"type": "module"` and existing files behind every `exports` target. The
`@schemavaults/package-exports-tests` workspace enforces all of this.

Turborepo builds the workspace packages in a package's `dependencies` and `devDependencies` before it (`^build`),
not the ones in its `peerDependencies`. A workspace package that is a peer dependency (those of `auth-ui` and
`trpc-backend-init`, `openapi-operations` for `auth-server-sdk`) is therefore also a `"workspace:*"` devDependency.
Without it everything still passes on a machine that has a built `dist/` and fails on a clean checkout (CI);
`@schemavaults/package-exports-tests` checks this as well.

### Linting
```bash
bun run lint                                         # Lint all packages via Turborepo
bun run lint --filter @schemavaults/auth-server      # Lint auth-server only
bun run lint --filter @schemavaults/auth-client-sdk  # Lint specific package
```

### Type Checking
```bash
bun run typecheck                                          # Type check all packages via Turborepo
bun run typecheck --filter @schemavaults/auth-server       # Type check auth-server only
bun run typecheck --filter @schemavaults/auth-client-sdk   # Type check specific package
bun run typecheck --filter @schemavaults/auth-server-sdk   # Type check specific package
bun run typecheck --filter @schemavaults/auth-common       # Type check specific package
bun run typecheck --filter @schemavaults/jwt               # Type check specific package
bun run typecheck --filter @schemavaults/app-definitions   # Type check specific package
bun run typecheck --filter @schemavaults/auth-ui           # Type check specific package
bun run typecheck --filter @schemavaults/openapi-operations # Type check specific package
bun run typecheck --filter @schemavaults/openapi-docs-ui    # Type check specific package
bun run typecheck --filter @schemavaults/e2e-auth-tests    # Type check test workspace
bun run typecheck --filter @schemavaults/package-exports-tests # Type check test workspace
```

### One-off Commands
```bash
# We use bun, not npm/yarn
# So use bunx where you would use npx
bunx tsc --noEmit
# Raw bunx calls should be avoided where possible to ensure that you have permission! For typechecking / linting use the appropriate Turborepo commands added to the root package.json
```

### Testing
```bash
# Unit tests (per-package using bun test)
bun run test --filter @schemavaults/jwt              # Run tests in jwt package
bun run test --filter @schemavaults/auth-common      # Run tests in auth-common package
bun run test --filter @schemavaults/auth-client-sdk  # Run tests in auth-client-sdk package
bun run test --filter @schemavaults/auth-server-sdk  # Run tests in auth-server-sdk package
bun run test --filter @schemavaults/openapi-operations # Run tests in openapi-operations package
bun run test --filter @schemavaults/openapi-docs-ui  # Run tests in openapi-docs-ui package
bun run test --filter @schemavaults/auth-ui          # Run tests in auth-ui package
bun run test --filter @schemavaults/package-exports-tests # Built dist/ of every published package loads in Node.js
```

## Architecture

### Monorepo Structure
- **auth-server/**: Next.js 16 App Router application - the main auth server deployed at auth.schemavaults.com
- **packages/**: Shared TypeScript libraries published to npm & GitHub Packages
- **tests/e2e-auth-tests/**: Cypress E2E test suite
- **tests/package-exports-tests/**: Regression tests (`bun test`, spawning the real `node`) that the built `dist/` of every published package loads in plain Node.js: relative imports name files, `exports` / `main` / `bin` targets exist, and each entry point loads with `import()` and `require()`. It depends on every published package, so a new package under `packages/` must be added to its devDependencies (a test fails otherwise)
- **tests/example-nextjs-resource-server/**: Example Next.js resource server for testing login via OAuth2 PKCE flow. Its `/api/*` routes are the trial run of `@schemavaults/openapi-operations`: every operation is declared in an `operation.ts` beside its own Next.js `route.ts` under `src/app/api/` (e.g. `src/app/api/health/`, `src/app/api/organizations/[organization_id]/greeting/`), the catalogue `src/lib/api/operations.ts` collects them for the single OpenAPI document (`src/lib/api/openapi-document.ts`, served by `src/app/api/openapi.json/route.ts`), `src/lib/api/app.ts` builds the per-route Hono apps with `createOperationsAppFactory()` (refusing operations missing from the catalogue), credential resolvers come from the server SDK's `createSchemaVaultsAuthResolvers()` in `src/lib/api/auth-resolvers.ts`, and `src/lib/api/routes.test.ts` checks that route files and catalogue match with `checkNextAppRouterRoutes()`. Its `/docs` pages are the trial run of `@schemavaults/openapi-docs-ui` (`src/app/docs/`). Every page renders inside the shared header and footer of `src/components/site/` (SchemaVaults logo, navigation between the demos), and the home page groups the demos by the client app they sign in as; most E2E specs start there, so keep its `h1`, its "Login" / "Register" `<button>`s and its link `data-testid`s, and keep header labels clear of texts specs select by (see `site-links.ts`). Its `/agents` pages are the worked example of auth for agents (`src/app/agents/`, `src/lib/agents/`): users sign in as the confidential client through its existing `/openid-client-confidential/login?next=/agents` route and start agent sessions (the `AgentSessions` component of `@schemavaults/ui`), each with a sandbox from `@schemavaults/sandbox-management-sdk` and a delegated token (RFC 8693) narrowed to the scopes the user picked; a fake model calls the example API from the sandbox, and the API introspects delegated tokens (`src/lib/api/delegated-token-introspection.ts`) so revoking an agent's access or signing out cuts it off at once. The sessions and their sandboxes run in the user's browser (`src/lib/agents/browser/`: a `SandboxProvider` over `localStorage`) and the sign-in lives in sealed HttpOnly cookies, so its server keeps no state and it runs on serverless hosts (Vercel) as everywhere else. The `agents` E2E suite drives it end to end; load the `delegated-tokens` skill before changing it.

### Package Dependency Hierarchy
```
@schemavaults/app-definitions                         ← Base types for apps/environments
  └─ @schemavaults/auth-common                        ← Shared auth types, middleware rules, PKCE, hashing
       ├─ @schemavaults/jwt                           ← JWT key management, token signing/verification (uses jose)
       │    └─ @schemavaults/auth-server-sdk          ← Server-side middleware, route protection for resource servers,
       │                                                the auth session route (`/auth-session-route`: keeps a resource
       │                                                server's refresh token in a first-party HTTP-only cookie),
       │                                                the RFC 9728 protected resource metadata route
       │                                                (`/oauth-protected-resource`, `SCHEMAVAULTS_RESOURCE_URL`),
       │                                                `auth-server-sdk codegen` CLI, the `/api-scopes` sub-export + `auth-server-sdk
       │                                                sync-scopes` CLI (define the API server's scopes from a manifest),
       │                                                the `/confidential-client` sub-export (a confidential backend's
       │                                                RFC 8693 token exchange for its agents, RFC 8628 device sign-in
       │                                                + RFC 7009 revocation);
       │                                                its build bundles the codegen templates below.
       │                                                Optional peerDep on openapi-operations for its `/openapi-operations`
       │                                                sub-export (`createSchemaVaultsAuthResolvers()`)
       │         └─ @schemavaults/trpc-backend-init   ← tRPC router factory with access-token validation
       │                                                (peerDeps: auth-server-sdk, app-definitions)
       ├─ @schemavaults/auth-client-sdk               ← Client SDK for API calls to auth server (uses openid-client)
       │    └─ @schemavaults/auth-react-provider      ← React hooks/context for auth state (uses SWR)
       │         ├─ @schemavaults/auth-ui             ← React components for auth flows (login, register, etc.)
       │         └─ @schemavaults/auth-resource-server-codegen-templates
       │                                              ← Auth pages the codegen CLI writes into resource servers. Not published
       │                                                on its own: auth-server-sdk's build copies them into its dist
       └─ @schemavaults/openapi-operations            ← OpenAPI-representable HTTP operations (zod v4 schemas + auth schemes
                                                        + handlers), OpenAPI 3.1 document generation
                                                        (@asteasolutions/zod-to-openapi), Hono app factory with Vercel
                                                        function / Next.js route handler adapters

@schemavaults/openapi-docs-ui                         ← React components (on @schemavaults/ui) + Next.js `docs/` page
                                                        factories to browse an OpenAPI document: routes, permissions, auth
                                                        details (standalone: no workspace dependencies)
```

Each package depends (directly or transitively) on every package above it on its branch. Two edges the tree
can't show: `auth-server-sdk` copies `auth-resource-server-codegen-templates` into its published dist at build
time, so a template change ships through `auth-server-sdk`; and `auth-server-sdk` has an optional peer dependency
on `openapi-operations` (only its `@schemavaults/auth-server-sdk/openapi-operations` sub-export needs it), so an
`openapi-operations` change also ships through `auth-server-sdk` (and on to `trpc-backend-init`). The `auth-server`
app consumes every package except `trpc-backend-init` and the codegen templates. The exact per-package edges, and
which version bumps cascade to which dependents, are in the `commit-changes` skill.

### OpenAPI operations & API docs

`packages/openapi-operations` is the shape of every HTTP endpoint in this repo. An operation is declared once
with `defineOperation()` (method, `{param}` path, zod request/response schemas, and an `auth` block: accepted
auth schemes + route guard + required scopes + organization role). From the same definitions
`buildOpenApiDocument()` emits an OpenAPI 3.1 document (with an `x-schemavaults-auth` extension carrying the
permission details) and `createOperationsApp()` builds a Hono app that builds a per-request context, resolves
credentials, validates the request and dispatches it; `toNextRouteHandlers()` / `toVercelHandler()` mount it.
Credential verification is pluggable per host via `authResolvers` keyed by scheme name (resolvers receive the
per-request context), so third-party resource servers reuse the definitions; resource servers get ready-made
resolvers for the SchemaVaults access-token schemes from `createSchemaVaultsAuthResolvers()` in
`@schemavaults/auth-server-sdk/openapi-operations` (built on `RouteGuardFactory` + the remote JWKS). Schemes
declare `principal: "user"` when their resolver always yields a user, so handlers of operations accepting only such
schemes get a non-null `ctx.auth.user` (the runtime fails closed with 401 otherwise; `requireUser(auth)` narrows
the rest). Required scopes are first-class. Scope definitions live in `@schemavaults/auth-common` (`src/scopes/`, also
the dependency-free `@schemavaults/auth-common/scopes` entry point, safe in client bundles; re-exported by
openapi-operations and both SDKs): `defineScopes({ key: { scope, description } })` / `defineScope()` / the built-in
`oidcScopes` (built from `OIDC_RESERVED_SCOPES`, whose zod-free home is `src/oidc/scope-names.ts`) declare a scope
once, and `formatScope()` / `parseScope()` / `scopeIncludes()` handle scope strings. Everything that takes a scope
takes definitions or bare strings: `requireAuth({ requiredScopes: [notesScopes.read] })` (all required, 403
`insufficient_scope`; `hasScopes(ctx.auth, scope)` checks optional ones in handlers), the client SDK's `login()` /
`register()` / `authorization_params` / `sendAuthenticateRequest()` `scope`, and the server SDK's route guard
`required_scopes`, `exchangeTokenForDelegatedToken({ scope })` and `syncApiServerScopes({ scopes:
Object.values(catalogue) })` (definitions are scope manifest entries). `buildOpenApiDocument({ additionalScopes })`
lists every scope with its description under the document-level `x-schemavaults-scopes` (rendered by the docs UI's
`ApiScopesCard` and the operation pages).
`requireAuth({ delegatedCallers: "refused" })` refuses principals that name an RFC 8693 actor (an
agent holding a delegated token for the user) with 403 `delegated_caller_refused`; the default `"allowed"` accepts
them. `buildOpenApiDocument({ documentRuntimeResponses: true })` also documents the runtime's own 400 / 401 /
403 / 415 / 500 responses with the `OperationErrorBodySchema` envelope (`components.schemas.OperationError`), and
`checkNextAppRouterRoutes()` (`@schemavaults/openapi-operations/nextjs/app-router-routes`) verifies that the
per-route `operation.ts` / `route.ts` files and the catalogue agree. Request bodies support
`lenientContentType` (parse `text/plain` / unlabelled JSON from callers that omit `Content-Type`) and
`documentOnly` (describe the body, let the handler parse it: protocol endpoints with mandated error formats).

`packages/openapi-docs-ui` renders such a document: `parseOpenApiDocument()` (framework-free model),
`ApiDocsIndex` / `ApiOperationPage` components, and `createApiDocsPages()` from the `nextjs` sub-export which
produces the `app/docs/page.tsx` + `app/docs/[slug]/page.tsx` pages (with `generateStaticParams`); its `backLink` /
`navigation` options put a way back into the host app at the top of every docs page. See each
package's README for usage.

#### The auth server's API (`auth-server/src/lib/api/`)

Every `auth-server/src/app/api/**/route.ts` is served by `@schemavaults/openapi-operations`:

- Each route folder holds an `operation.ts` (one `defineOperation()` per HTTP method, `path` matching the folder:
  `[app_id]` ↔ `{app_id}`) next to a `route.ts` that only does
  `export const { GET, POST } = apiRouteHandlers([getFoo, createFoo])`. Large handlers stay in sibling files.
- `src/lib/api/app.ts` — `apiRouteHandlers(operations, { preflight?, configure? })` builds one small Hono app
  per route file (no global catch-all) with the shared auth resolvers, a lazily-opened per-request
  `dbh`/`redis` context (`AuthServerRequestContext`, released after the response) and exception capture to the
  ERRORS table. `preflight` answers CORS `OPTIONS` outside the document; `configure` adds Hono middleware
  (e.g. per-client-app CORS headers on every response).
- `src/lib/api/context.ts` — `defineOperation` bound to `AuthServerApiContext` + `UserData`
  (`ctx.context.{db,dbh,redis,environment,debug}`, `ctx.auth.user`).
- `src/lib/api/auth-schemes.ts` + `auth-resolvers/` — the credentials the API accepts: `sessionSchemes`
  (auth server refresh-token cookie, access-token cookie, `Authorization: Bearer`) resolved through the server's
  own `RouteGuardFactory` (revocation, disabled accounts, org roles), the per-client-app refresh cookie (whoami
  only) and JWKS access assertions (resource-server endpoints). `requireAuth({ schemes: sessionSchemes })`
  replaces the retired `withAuthenticatedApiRouteGuard`; `routeGuard: "admin"` replaces `withAdminApiRouteGuard`.
  Standards endpoints (`/api/oidc/*`, login/register) stay `publicAccess()` and keep their protocol-mandated
  parsing / error bodies (`documentOnly` bodies).
- The resource-server endpoints (`src/app/api/resource-server/**`, catalogue `operations/resource-servers.ts`,
  `API_TAGS.resourceServers`) authenticate the calling API server with `jwksAccessAssertionScheme`; all of them
  read except `PUT /api/resource-server/apis/{api_server_id}/scopes`, the scope sync (creates and updates the API
  server's scopes from its manifest, never deletes; manifests are described by the public JSON Schema at
  `/json-schema/api-server-scopes.json`, a plain Next.js route outside `/api`). People who manage an API server
  import the same manifest in the console (`PUT /api/apis/{api_server_id}/scopes`, the "Import manifest" dialog on
  `/apis/[api_server_id]`), whose `$schema` may name any deployment's schema. See the `api-scopes` skill.
- `src/lib/api/schemas.ts` (shared envelopes), `domain-schemas/<domain>.ts` (per-domain shared schemas),
  `tags.ts` (exactly one `API_TAGS.*` per operation).
- `src/lib/api/operations/<domain>.ts` — the catalogue. Route files do NOT import it (bundles stay small);
  `src/lib/api/routes.test.ts` (`bun test`, via `checkNextAppRouterRoutes()`) enforces that every route file's
  operations are catalogued, every catalogued operation has its route file, and the document lists exactly the
  catalogued paths. Adding an
  endpoint = `operation.ts` + `route.ts` + one line in the domain catalogue. Production Docker images strip
  `src/app/api/test` and empty `operations/test-environment.ts` (see `auth-server/Dockerfile`).
- `GET /api/openapi.json` (`src/app/api/openapi.json/route.ts`, built by `src/lib/api/openapi-document.ts`)
  and the `/docs` pages (`src/app/docs/`, via `@schemavaults/openapi-docs-ui`) are generated from the catalogue.
  The E2E suite `tests/e2e-auth-tests/cypress/e2e/api_contract/` pins the document, the docs pages and the wire
  contract of the API (credential sources, envelopes, text/plain JSON bodies).

### auth-server Structure
- `src/app/` - Next.js App Directory
- `src/app/api/` - Next.js API routes (auth endpoints, admin endpoints, token management), each declared as an OpenAPI operation (see above)
- `src/app/docs/` - Generated API reference pages (`/docs`, `/docs/[slug]`)
- `src/app/robots.ts` / `src/app/sitemap.ts` - `/robots.txt` and `/sitemap.xml`, built per request by `src/lib/seo/crawler-policy.ts` on the deployment's own auth server URL. The sitemap lists `PUBLIC_PAGE_PATHS` plus one `/docs/<slug>` page per catalogued operation; a production robots.txt disallows `CRAWLER_DISALLOWED_PATH_PREFIXES` (the API, every `(authenticated)` page, mid-flow auth pages) and links the sitemap, while every other environment disallows everything. `crawler-policy.test.ts` fails when a page is neither listed nor disallowed; load the `crawler-policy` skill whenever you add, move or remove a page.
- `src/lib/page-metadata/` - Browser tab titles: every page exports `generateMetadata = pageTitleMetadata("<its route>")`, which sets `"<PAGE_TITLES entry> | <friendly name>"`. The titles are fixed strings on purpose: `generateMetadata` runs outside the page's route guard and its `<title>` is sent even when the guard redirects (signed-out requests and link unfurlers get it in the 307 body), so never build a title from route params, search params or the database. `/` keeps the root layout's title and the `/docs` pages are titled by `@schemavaults/openapi-docs-ui`. `page-titles.test.ts` fails for a page without its entry or with metadata of its own; the E2E spec `misc/PageTitles.cy.ts` pins that titles never name an organization or user.
- `src/lib/api/` - The OpenAPI operations runtime of the auth server (context, auth schemes/resolvers, catalogue, document)
- `src/app/(client)/device/` - The device authorization grant's verification page (`/device`, RFC 8628): a signed-in user enters the code a CLI / TV app shows and approves or denies its request (`src/components/DeviceVerification/`, `/api/auth/device/*`). Load the `device-authorization-grant` skill before changing the device flow.
- Fixed-expiry sign-in flows show a countdown ring (`FlowExpiryCountdown` in `@schemavaults/auth-ui`, on `@schemavaults/ui`'s `CircularProgress`): the device code on `/device`, third-party PKCE sign-in requests (`PkceFlowExpiryCountdown` in `src/components/PkceFlowExpiry/`, from the flow's `challenge_time`; on the login / register form, the consent screen and the verify-email interstitial, which disable their submit once it expires), and the MFA challenge (`MfaChallengeForm`'s `expires_at` + `challenge_duration_ms`). Add one to any new flow with a fixed expiry.
- `src/lib/security-headers/frame-protection.ts` - Clickjacking protection: `next.config.ts` `headers()` sends `Content-Security-Policy: frame-ancestors 'none'` + `X-Frame-Options: DENY` on every path, so no origin can frame any page. Next.js drops a header a route handler sets when `next.config.ts` already set it, so a route handler with its own CSP must have its path segment listed in `ROUTE_HANDLER_OWNED_CSP_SEGMENTS` (today: `/branding/*`) and include `FRAME_ANCESTORS_NONE_DIRECTIVE` itself. Pinned by `frame-protection.test.ts` and the E2E spec `misc/ClickjackingProtectionHeaders.cy.ts`.
- `src/lib/csrf/` - CSRF protection. `SameSite=Strict` cookies do not stop it: browsers send them from every sibling subdomain (`*.schemavaults.com` is one site), so only the origin tells a request from the auth server's own pages apart (`evaluateRequestOrigin()`, `request-origin.ts`: `Sec-Fetch-Site` must not be `cross-site` / `same-site`, `Origin` must name this host; callers sending neither header are non-browser and carry no victim cookies).
  - Login CSRF: `refuseCrossSiteCredentialPost(req)` refuses a body not labelled `application/json` (415: what an HTML form can send) and browser requests from another origin (403), before the body is read. `POST /api/auth/login`, `/register` and `/mfa/verify` call it first; any new endpoint that signs a browser in from credentials in the body must too. Pinned by `cross-site-credential-post.test.ts` and the E2E spec `misc/LoginCsrfProtection.cy.ts`.
  - Session CSRF: the API's cookie resolvers (session refresh cookie, access-token cookie, per-client-app cookie) call `mayAuthenticateWithCookie(c)` (`src/lib/api/auth-resolvers/cookie-credential-guard.ts`, on `evaluateCookieCredential()` in `cookie-credential.ts`) before verifying the cookie, so every operation is covered: on a state-changing request (any method but GET / HEAD / OPTIONS) whose `Origin` / `Sec-Fetch-Site` name another origin the cookie is refused with 403 `error: "cross_site_request"` (`CROSS_SITE_REQUEST_ERROR`) before the body is read, unless an `Authorization` header is present, in which case the cookie is ignored and the bearer scheme decides (a page cannot make a browser send one). Without it a page on a sibling subdomain could post a form or a `no-cors` fetch that acts as the user, e.g. record their consent to its app and collect a code through a silent `prompt=none` sign-in. So GET operations must never change state, and `lenientContentType` (text/plain JSON) bodies are only reachable same-origin or by non-browser callers. The operations that record a consent or mint an authorization code (`POST /api/apps/{app_id}/authorize`, `/api/auth/session/generate-authorization-code`, `/api/auth/device/approve`) also keep strict JSON bodies (no `lenientContentType`, so form bodies get the runtime's 415 from browsers that send neither header); any new one must too. Pinned by `cookie-credential.test.ts`, `cookie-credential-guard.test.ts` and the E2E specs `api_contract/CrossSiteCookieRequests.cy.ts` and `example_resource_server/ConsentCsrfProtection.cy.ts`.
- `src/app/(client)/` - Client-side pages with route groups
- `src/app/(client)/(authenticated)/` - Routes requiring authentication
  - Organization pages live under `/orgs`: `/orgs` (the current user's memberships + pending invitations, built from `MyOrganizationsStatsRow`/`MyOrganizationsCard`/`PendingInvitationsCard` in `@schemavaults/auth-ui`), `/orgs/[organization_id]` (org detail), and `/orgs/new`. Members join through invitations (`POST /api/organizations/[organization_id]/invitations`, owners and admins), except that platform admins can add a user (themselves included) directly with `POST /api/organizations/[organization_id]/members` (`routeGuard: "admin"`; revokes the user's pending invitation to the org; refuses system orgs and service accounts — an organization-owned app's service account joins its organization, as a `member` only, through `PUT /api/apps/[app_id]/service-account/organization-membership` instead, see the `client-credentials-grant` skill), via `AssignOrganizationMemberDialog` in `@schemavaults/auth-ui` on the org page ("Add Member") and `/admin/users/[uid]` ("Add to Organization"); the E2E specs `organizations/DirectMemberAssignmentAuthorization.cy.ts` + `AdminDirectMemberAssignmentApi.cy.ts` pin that every non-admin (owners included) is refused. An invitation is made out either to a user id (`invitee_uid`) or to an e-mail address (`invitee_email`, migration 00061), never both, and anyone can create an organization and invite, so the invitation endpoints must not tell an owner about accounts. *By e-mail* the invitation names the address only and is created, listed and revocable the same way whether a verified account, an unverified account or nobody holds it: no account is looked up before the response (the e-mail goes out afterwards, `sendTeamInvitationEmailAfterResponse()`), and neither the response, the invitation list nor the audit log names a user id. The account that holds the address as its *verified* address sees it in `GET /api/me/invitations` and may answer it (`mayRespondToInvitation()` in `src/lib/auth-db/organizations/invitation-invitee.ts`; answering binds `invitee_uid`), so it also waits for someone who registers and verifies the address later; an unverified account is refused like a stranger, because anyone can register an address they do not own. *By user id* the account's e-mail address is never returned (`toOrganizationInvitationResource()`; the sent-invitations table shows "User ID …"), `data.invitee.email_verified` / `invitee_email_verified` tell the owner whether the invitee can accept yet, and accepting is refused until they verify (403 `error: "email_verification_required"`; the invitation stays pending, declining stays open). A pending invitation by user id and one by address never answer for each other (a 409 would link the two). Directly adding a user *by e-mail* (`POST .../members`, administrators) still refuses an unverified address (409 `error: "email_not_verified"`). Invitations are rate limited per inviter, per organization and per invitee (see the `rate-limiting` skill). E2E specs whose users join an organization must call `cy.verify_email_via_request(email)` first (`cy.invite_and_accept_org_membership()` does); `organizations/UnverifiedEmailInvitations.cy.ts` and `organizations/InvitationAccountEnumeration.cy.ts` pin the rules. The legacy `/org/*` paths are permanently redirected to `/orgs/*` by `redirects()` in `next.config.ts`; link to `/orgs/...` in new code. `/admin/organizations` lists every organization and shares the "Your organizations" stat card (`MyOrganizationsStatCard`, backed by `useMyOrganizations()`; SSR-preloaded via `listUserOrganizationMembershipDetails` in `src/lib/auth-db/organizations/`).
  - Organizations can require MFA of their members (migration 00048; `PUT /api/organizations/[organization_id]/mfa-requirement`, owners + platform admins, `OrganizationMfaRequirementCard` on the org page). Users without a verified factor cannot join (invitation accept / direct assignment answer `error: "mfa_required"`); existing members without one get a grace period and the mail server's `organization-mfa-required` email, are suspended once it ends (`listUserOrganizationMemberships()` leaves the membership out) and removed by the daily `/api/admin/organizations/enforce-mfa-requirements` job, which records each removal (`ORGANIZATION_MFA_REMOVALS`, migration 00050) for the daily admin report. Load the `mfa` skill before touching any of it.
- `src/lib/auth-db/` - Database resource groups for users, organizations, apps, APIs, JWT keys
- `src/lib/audit-log/` - The user and organization audit logs: `recordAuditEvent(db, { event_type, actor, subject, organization_id, request, details })` (never throws) writes a row to `AUDIT_EVENTS` (migration 00054) from the handlers of security-relevant actions (sign-ins and refused attempts, password resets, MFA changes, app authorizations, administrator actions on an account, organization invitations / membership / role / MFA requirement changes). Users read their own events at `GET /api/me/audit-log` (`/account/audit-log`), organization owners and platform admins read an organization's at `GET /api/organizations/[organization_id]/audit-log` (`/orgs/[organization_id]/audit-log`); a request's `ip_address` / `user_agent` are only returned to the user who made it. Events older than the `audit_events_retention_days` server setting (default 180, 0 = keep) are deleted by the daily `/api/admin/logs/purge-expired` job (see below). Load the `audit-log` skill before adding a security-relevant action or an event type.
- `src/lib/account-deletion/` - Self-service account deletion with a grace period: a signed-in user schedules their own account's deletion on `/account/deletion` with their password (`POST /api/me/account-deletion`, delegated callers refused); one row of `ACCOUNT_DELETION_REQUESTS` (migration 00062) per pending request, deleted on cancellation. The account stays usable, a dashboard banner shows the pending deletion, and the `account-deletion-scheduled` e-mail carries a single-use cancellation link (only its SHA-256 digest is stored; the public `/auth/cancel-account-deletion` page posts it to `POST /api/auth/account-deletion/cancel`, a GET changes nothing). Cancelling signed in is `DELETE /api/me/account-deletion`. The daily job `/api/admin/account-deletions/process-due` deletes due accounts with `deleteUser()` and skips disabled accounts and blocked ones (platform administrators, who cannot delete their own account and are deleted by another administrator; the sole owner of an organization with other members), which stay pending. The daily admin report lists the pending deletions and what holds the overdue ones (`loadAccountDeletionDailyReport()`; `getAccountDeletionSkipReason()` is the one rule the job and the report share). Settings `allow_account_self_deletion` (default on) and `account_deletion_grace_period_days` (default 14). Load the `account-deletion` skill before changing it, or what `deleteUser()` deletes.
- `src/lib/email-verification/` - The "verify your email before a third-party hand-off" gate: `isEmailVerificationRequiredForClientApp()` (`third-party-app-gate.ts`, backed by the `require_email_verification_for_third_party_apps` server setting, default on; never gates the auth server's own app id) is consulted by every surface that mints an authorization code (`/api/auth/login`, `/api/auth/register`, `/api/auth/mfa/verify`, `/api/auth/session/generate-authorization-code`, and the already-signed-in branch of `/auth/login`). Gated flows answer `kind: "email_verification_required"` (session cookie set, no code) and the UI parks the user on `/auth/verify-email/required?<flow params>` (`verify-email-required-href.ts` builds it), which offers a resend, polls `whoami`, and resumes the flow through `/auth/login?<flow params>` once the address is verified. Unverified users also see `<EmailVerificationBanner />` on the dashboard. E2E specs that sign a user in to a third-party app must call `cy.verify_email_via_request(email)` first.
- `src/components/` - Next.js/React.js client components specific to the auth server
- `src/lib/AuthServerJwtKeysManager/` - JWT key lifecycle management
- Error capture to the ERRORS table (`/admin/errors`): `captureServerException(db, err, opts)` (never throws; records the `cause` chain and Postgres error fields), `reportServerException(err, opts)` where no db handle is in scope (opens its own; `throttle_ms` for hot fallback paths). The API runtime records errors thrown by operations and by a route's preflight / middleware; `src/instrumentation.ts` (`onRequestError`) records what Next.js catches (Server Components, other route handlers). A `catch` that answers with a fallback, a redirect, a 4xx/5xx or a protocol error body must record the error itself first unless it can only be bad caller input.
- Log retention (`src/lib/log-retention/`): the daily scheduled job `GET`/`POST /api/admin/logs/purge-expired` (`defineScheduledJobOperations()`, a Vercel cron in `auth-server/vercel.json` and a host crontab entry for `deploy/`) deletes the rows of `AUDIT_EVENTS`, `ERRORS` and `USER_EMAIL_LOG` older than the `audit_events_retention_days`, `server_errors_retention_days` and `user_email_log_retention_days` server settings (each 180 days by default; 0 keeps that log), one log at a time, and reports per-log counts and cutoffs; a log that fails is recorded to ERRORS and the run answers 500 after the others were purged. `CLIENT_ERRORS` keeps its own retention (`client_error_reports_retention_days`, `/api/admin/client-errors/purge-expired`). A new table of security or error logs belongs in `RETAINED_LOGS` (`retained-logs.ts`) with a retention setting of its own.
- Anonymized log counts (`src/lib/log-rollups/`, tables `LOG_ROLLUP_DAYS` / `LOG_ROLLUPS`, migration 00063): the daily scheduled job `GET`/`POST /api/admin/logs/roll-up` counts each finished UTC day of `AUDIT_EVENTS`, `ERRORS`, `USER_EMAIL_LOG` and `CLIENT_ERRORS` (oldest first, at most 90 days a log per run, never twice) by coarse dimensions per log (`ROLLUP_LOGS` in `rollup-logs.ts`: event type, reason, app, browser/OS family, error name, route pattern, e-mail type/provider...), with events and distinct people per row. No account id, e-mail or IP address, organization id, raw user agent or message is stored (`row-dimensions.ts` keeps people only as in-memory keys); a group of fewer than `log_rollup_min_group_size` people (default 5) has its secondary dimensions set to `*` and is merged, and what is still too small goes into one all-`*` remainder row whose `people` is null. Rollups are never deleted by the retention jobs; the purge job rolls up first (failure recorded, purge still runs). With `log_rollup_sync_url` (https, default empty = off) and `PRIVATE_LOG_ROLLUP_SYNC_SECRET` (≥ 32 chars), each new day is POSTed as a `schemavaults.log-rollup.v1` JSON document signed `X-SchemaVaults-Signature: t=..,v1=<HMAC-SHA256 of "t.body">` with `Idempotency-Key: auth-server:<log>:<day>` (stops at the first failure, retried next run). Admins export the counts at `GET /api/admin/logs/rollups?from=&to=&log=` (≤ 366 days). `log_rollups_enabled` (default true) turns it all off. A new log column only becomes a dimension after a privacy review: never add identifiers or free text. Receivers for the push live in `log-rollup-sinks/` (not a workspace: `aws-dynamodb/` is a SAM-deployed Lambda writing DynamoDB, `gcp-bigtable/` a Cloud Run function writing Bigtable, both sharing `shared/rollup-receiver.mjs`, which verifies the signature and the document; `cd log-rollup-sinks && bun test`). Keep the receivers in step with `rollup-document.ts` when the document changes.

### Building UI Components

All user interfaces should be built using `@schemavaults/ui` and `@schemavaults/theme`. Most shadcn & radixui components are available from here.

`@schemavaults/auth-ui` and `@schemavaults/openapi-docs-ui` peer-depend on `@schemavaults/ui` with a wide range (`>=0.125.0 <1.0.0`) and pin the version they are built and tested against in `devDependencies`. When upgrading `@schemavaults/ui`, bump that devDependency (and the apps' pins), not the peer range; raise the range's floor only when one of them starts using an API a newer `@schemavaults/ui` added.

### UI Components

- `@schemavaults/auth-ui` - React components for working with auth datatypes (e.g. users table, organizations table, apps table, APIs table)
- `@schemavaults/auth-server/src/components` - React components for auth-server flows (login, register, etc.)

### Database
Uses `@schemavaults/dbh` with Kysely for Postgres (Neon serverless compatible). Tables are managed via resource groups in `src/lib/auth-db/`. The `SCHEMAVAULTS_DBH_ADAPTER` env var (resolved at call time by `ServerlessDatabase` in `src/lib/auth-db/serverless-database.ts`) selects how the server connects: `postgres-neon-proxy` (default; Neon-compatible WebSocket proxy) or `postgres` (direct TCP `pg` Pool, used by the single-VM `deploy/` stack).

##### Starting development database
```bash
bun run dev:db
# you may also need to run migrations (if changing database schema or first run)
```

#### Database Migrations

##### Making changes to the database schema
- Make sure that the live database types are defined in `src/lib/auth-db/auth-database-types.ts`. New tables should be defined here.
- Database migrations are defined in `src/lib/auth-db/migrations/` to make the database match the live database types. New migrations are in the format `<5 digit chronological migration id>_<migration_name>.ts`. If the last update was `00012_my_twelth_migration.ts`, the next migration should be `00013_my_thirteenth_migration.ts`. Each migration file should have a `up` and `down` function that defines the migration and its reverse operation.

##### Database Migration in Development
Database migrations need to be run before starting the auth-server (if changing database schema or first run):
```bash
bun run dev:migrate
```

##### Database Migration for E2E tests
POST => `{api_server_base_url}/api/test/seed/migrate-test-environment-db`

The E2E Cypress tests will automatically run migrations before the test suite by using this endpoint.

### Environment Variables
Copy `auth-server/.env.example` to `.env.local`. Key variables:
- `POSTGRES_*` - Database connection
- `PRIVATE_GLOBAL_PASSWORD_SALT` - For password hashing
- `PRIVATE_SUPERUSER_INVITE_CODE` - Creates admin invite code on first registration

There is an interactive helper script for initializing environment variables for the development environment:
```bash
bun run dev:init-env
```

## Continuous Integration & Continuous Delivery (C.I. & C.D. )

The `.github/workflows` directory contains GitHub Actions workflows for automatically testing & publishing the `@schemavaults/auth` application/package suite.

## E2E Testing

The Cypress E2E suite lives in `tests/e2e-auth-tests/` (specs under `cypress/e2e/`, reusable commands such as `cy.login()`/`cy.register()` in `cypress/support/` and the `@schemavaults/cypress-e2e-auth-tests-helper-commands` workspace). Load the `e2e-auth-tests` skill before writing, debugging, or running E2E tests; it covers suite organization, local/CI execution, and white-label app-id handling in specs.

## Deep-dive Skills

The sections below used to live in this file. Each now lives in a Claude Code skill under `.claude/skills/` so it is loaded only when relevant — invoke the skill (or read its `SKILL.md`) before working on the area:

| Skill | Load it when working on |
| --- | --- |
| `white-label-branding` | `SCHEMAVAULTS_AUTH_SERVER_*` env vars, branding assets/copy, error pages, the owner organization, the auth server app id/URL, cookie domains |
| `app-api-ownership` | who owns / can manage apps and API servers (`owner_type`, user-owned resources, `auth-server/src/lib/ownership/`), app/API list queries, the `/apps` and `/apis` pages, the Owner field of the create app / API server dialogs |
| `mfa` | TOTP, passkeys, recovery codes, the login MFA challenge, the `/mfa` page, organization MFA requirements (grace periods, suspension, the enforcement job, `OrganizationMfaRequirementBanner`) |
| `oidc-subject-claim` | the OIDC `sub` claim format on id_token / userinfo / introspection, `UserData.sub` (OIDC form, lazily upgraded from a bare uuid) |
| `plain-oauth2-grants` | authorization requests without `openid` (OAuth-only / MCP clients), scope handling at the authorize and token endpoints |
| `oidc-confidential-clients` | client secrets, `client_secret_basic`/`_post`, token introspection callers (apps by secret, API servers by `private_key_jwt`), RFC 7009 token revocation (`POST /api/oidc/revoke`, including a client's delegated tokens), explicit callback URL allowlists (public clients accept no `redirect_uri` without one; only confidential clients fall back to any path on their domains; the auth server's own app accepts none at all), `redirect_uri` validation, creating an app with its initial domains / callback URLs |
| `resource-server-organization-memberships` | resource servers asking the auth server about their users' organization memberships (`/api/resource-server/organizations/{organization_id}/members/{uid}/role`, `/api/resource-server/users/{uid}/organizations`), the admin-only per-API-server `organization_membership_visibility` grant, the `X-Subject-Token` binding, the server SDK's `listUserOrganizations()` / principal `listOrganizationMemberships`, and why `useMyOrganizations()` only works on the auth server |
| `api-scopes` | per-API-server OAuth scopes (`API_SERVER_SCOPES`, `/api/apis/[api_server_id]/scopes`, `ApiServerScopesCard`), the RFC 8707 `resource` of authorization requests (`resolveAuthorizationCodeGrant()`), per-app scope allowances (users / service account, `AppScopeAllowancesDialog`), first-party connections whose consent is implicit (`APP_API_SCOPE_POLICIES.first_party`, admin-only `/api/apis/[api_server_id]/connect_app/[client_app_id]/first-party` or the connect request's `first_party` body, `recordImplicitConsentForGrant()` in `generateAuthorizationCode()`), per-scope user consent (consent screen checkboxes, incremental consent, `prompt=consent` / `prompt=none`), the third-party access page (`/account/connected-apps`, `/api/me/connected-apps`), the `scope_api_server_id` binding on codes / refresh tokens, access-vs-refresh scope on the token grants, `requiredScopes` with API scopes, scope sync from resource servers (`PUT /api/resource-server/apis/{api_server_id}/scopes`, `/json-schema/api-server-scopes.json`, `auth-server-sdk sync-scopes`), importing an `api-scopes.json` manifest in the console (`PUT /api/apis/{api_server_id}/scopes`, `ImportApiScopeManifestDialog`; `$schema` may name any deployment) |
| `client-credentials-grant` | `grant_type=client_credentials` M2M tokens, per-app service accounts (`USERS.service_account_app_id`, the `service_account` token claim), the `/api/apps/[app_id]/service-account` management surface, a service account's (virtual) membership of its app's owning organization |
| `dynamic-client-registration` | RFC 7591 `POST /api/oidc/register` (MCP clients), RFC 9728 protected resource metadata of resource servers (`SCHEMAVAULTS_RESOURCE_URL`, `createOAuthProtectedResourceMetadataRoute()`), the `allow_dynamic_client_registration` setting, the ownerless `dynamic-client-registration` owner type, RFC 8707 resource-URL audiences (`allow_dynamic_clients` / `resource_url_match_mode` on API servers, `aud` = resource URL, `accepted_audiences` in the server SDK), API server domain ownership verification (verified domains take precedence in resource-URL resolution; unverified ones stop resolving once the `require_api_server_domain_verification` server setting is on, default off: DNS TXT `_<app id>-domain-verification.<host>` (the deployment's own app id, e.g. `schemavaults-auth`) or administrator attestation, `POST /api/apis/[api_server_id]/domains/[api_server_domain_ref_id]/verify`, `src/lib/api-server-domain-verification/`, migration 00057; compare-and-set verification writes, ref ids never reused: migration 00058), creating an API server with its initial domains (`POST /api/apis` `initial_domains`, registered unverified), the `dynamic_client_registration` E2E suite |
| `delegated-tokens` | RFC 8693 delegated access tokens (an agent acting for a user): the `act` claim, how resource servers see the actor (route guards, principals, introspection), the per-API-server `accept_delegated_tokens` opt-in (`PUT /api/apis/{api_server_id}/delegated-token-policy`, `ApiServerDelegatedTokensCard`), the `issueOidcTokens({ actor })` issuance gate, the RFC 8693 token exchange grant that mints them for a confidential client's agents (`grant_type=urn:ietf:params:oauth:grant-type:token-exchange`, actor = the app's service account), and revoking them at `/api/oidc/revoke` |
| `device-authorization-grant` | the RFC 8628 device authorization grant: `POST /api/oidc/device_authorization`, the `device_code` grant at the token endpoint, the per-app opt-in (`/api/apps/[app_id]/device-authorization`, `AppDeviceAuthorizationCard`), the `/device` verification page and `/api/auth/device/*`, `DEVICE_AUTHORIZATIONS` (migration 00055), the SDKs' device sign-in helpers |
| `client-sdk-token-flows` | `@schemavaults/auth-client-sdk` code/refresh exchange via `openid-client`, the token-endpoint extensions, the discovery document |
| `docker-deployment` | `auth-server/Dockerfile` targets, the `deploy/` compose stack, nginx configuration |
| `client-error-reporting` | the SDK's error reporting (`reportError()`, `disable_telemetry`), the `POST /api/client-errors/{client_app_id}` intake and its limits, the `CLIENT_ERRORS` table and the `client_error_reports_*` / `accept_client_error_reports` settings, the `/admin/client-errors` dashboard |
| `audit-log` | the user and organization audit logs: `AUDIT_EVENTS`, `recordAuditEvent()` and the event types, which handlers record what, the `/api/me/audit-log` and `/api/organizations/[organization_id]/audit-log` endpoints (pagination, who may read, address redaction), the `/account/audit-log` and `/orgs/[organization_id]/audit-log` pages, what happens to the rows of deleted users and organizations, the retention period (`audit_events_retention_days`) |
| `account-deletion` | self-service scheduled account deletion: `ACCOUNT_DELETION_REQUESTS` (migration 00062), `src/lib/account-deletion/`, the `allow_account_self_deletion` / `account_deletion_grace_period_days` settings, the blockers, `/api/me/account-deletion`, `POST /api/auth/account-deletion/cancel` and its e-mailed single-use token, the `/api/admin/account-deletions/process-due` job, the `/account/deletion` and `/auth/cancel-account-deletion` pages and the dashboard banner, the "Scheduled account deletions" section of the daily admin report |
| `crawler-policy` | adding, removing, renaming or moving an auth-server page (`page.tsx`, route groups, redirects), deciding whether it belongs in `/sitemap.xml` or is disallowed in `/robots.txt`, the `src/app/robots.ts` / `sitemap.ts` routes |
| `e2e-auth-tests` | writing, debugging, or running the Cypress suite |
| `verify` | booting and driving the auth-server locally to verify a change |
| `commit-changes` | committing (package version bumps and the `<package>:<version> - <summary>` subject convention) |
| `rate-limiting` | adding or changing a rate limit or lockout (`auth-server/src/lib/rate-limit/`), any endpoint that verifies a guessable secret (password, TOTP / recovery code), sends e-mail, or creates rows for anonymous callers, the login and MFA proof lockouts, client IP extraction and the proxy headers per-IP limits trust, the `rate_limiting` E2E suite |
| `small-modules` | writing new code or refactoring: keeping modules under ~200–300 lines, and splitting a large file the way the repo does (one export per file, `shared.ts`, `types.ts`, `index.ts` barrel) |

## NextJS Documentation

Your training data is likely outdated; documentation on the current version of NextJS is available at: `./auth-server/node_modules/next/dist/docs/`.
