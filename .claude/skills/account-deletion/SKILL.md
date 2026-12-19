---
name: account-deletion
description: Self-service scheduled account deletion with a cancellation grace period — the `ACCOUNT_DELETION_REQUESTS` table (migration 00062, which also adds `account_deletion_scheduled` to `USER_EMAIL_LOG`), `auth-server/src/lib/account-deletion/` and `src/lib/auth-db/account-deletion-requests/`, the `allow_account_self_deletion` and `account_deletion_grace_period_days` server settings (`src/lib/config/account-deletion-settings.ts`), the blockers (`administrator`, `sole_owner_of_organizations`), `GET`/`POST`/`DELETE /api/me/account-deletion`, the public `POST /api/auth/account-deletion/cancel`, the daily job `/api/admin/account-deletions/process-due`, the mail server's `account-deletion-scheduled` e-mail and its single-use cancellation token, the `ACCOUNT_DELETION_*` rate limits, the `user.account_deletion_scheduled` / `user.account_deletion_cancelled` audit events, the `/account/deletion` and `/auth/cancel-account-deletion` pages (`src/components/AccountDeletion/`, the dashboard banner), the test-only endpoints and the `account/AccountDeletion*.cy.ts` specs. Use when touching any of these, when changing what `deleteUser()` deletes, or when adding something that should stop an account from being deleted.
---

# Self-service account deletion

A signed-in user schedules the deletion of their own account on
`/account/deletion`, confirming with their password. Nothing is deleted then: a
grace period starts (14 days by default) during which the account stays fully
usable (sign-in, third-party apps) and the deletion can be cancelled, signed in
or with the link of the e-mail sent when it was scheduled. A daily scheduled job
then deletes the account with the existing `deleteUser()`
(`src/lib/auth-db/users/delete-user.ts`: cascades, deletes the organizations the
user was the only member of, tombstones the uid). Access tokens already issued
stay verifiable until they expire (see `deleteUser()`'s comment).

Everything lives in the `auth-server` app; no package exposes it (no SDK methods,
no `@schemavaults/auth-ui` components).

## Storage (migration `00062-account-deletion-requests.ts`, `src/lib/auth-db/account-deletion-requests/`)

- `ACCOUNT_DELETION_REQUESTS`: a row **is** a pending request. Cancelling deletes
  it, deleting the account cascades it away (`fk_account_deletion_request_uid`).
  There is no status column and no history; the audit log is the history.
  - `uid` UNIQUE: one pending request per account. `createAccountDeletionRequest()`
    lets the unique violation through; the caller turns it into the 409.
  - `requested_at`, `scheduled_for` (end of the grace period): Unix epoch ms. No
    CHECK ties them together, because the test environment moves `scheduled_for`
    into the past. Index on `scheduled_for` for the job.
  - `grace_period_days`: a snapshot of the setting. Changing the setting never
    moves pending requests.
  - `cancel_token_hash` UNIQUE: SHA-256 hex (`hashToken()`) of the e-mailed token.
    The token itself is never stored, and the digest never leaves the folder's
    queries (`REQUEST_COLUMNS` in `shared.ts` omits it).
  - `notification_sent_at`: when the mail server accepted the e-mail; NULL until
    then (the job retries it). The API exposes it as `notification_sent`.
- The same migration widens `chk_user_email_log_email_type` with
  `'account_deletion_scheduled'`; `down` deletes those log rows, restores the
  00049 constraint and drops the table (cancelling every pending deletion).

## Settings (`server-setting-keys.ts`, read by `loadAccountDeletionSettings()`)

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `allow_account_self_deletion` | boolean | `true` | Off: scheduling answers 403 `account_deletion_disabled`. Pending requests still run and can still be cancelled. |
| `account_deletion_grace_period_days` | integer 1–90 | `14` | Grace period of new requests. |

The bounds and the default are also constants in `src/lib/account-deletion/policy.ts`
(client-safe, with `computeAccountDeletionDate()`, `getAccountDeletionDaysRemaining()`
— whole days rounded up, never below 0 — and `isAccountDeletionDue()`).

## Blockers (`blockers.ts`) and impact (`impact.ts`)

The organization blocker and the impact are built from
`listAccountOrganizationMemberships()` (`organization-memberships.ts`: real
`organization_membership_roles` rows, never the hardcoded system organizations).

- `administrator` (always first): the account is a platform administrator
  (`users.admin`). Administrators cannot delete their own account, whatever other
  administrators exist. The product has no way to remove the flag, so another
  administrator deletes an administrator's account through the admin API
  (`DELETE /api/admin/users/{uid}`) or the console.
- `sole_owner_of_organizations` (with the organizations): the account holds
  `owner` in an organization that has other members but no other owner.
  Organizations where the account is the **only member** are not a blocker: they
  are deleted with it and listed in the impact.

Blockers are evaluated when scheduling (409), by `GET` (the status's `blockers`)
and again by the job inside its transaction; a blocked due request is skipped and
stays pending, so resolving the blocker lets the next run delete the account. A
user promoted to administrator during the grace period is therefore skipped with
`administrator`, and their request stays pending.

`getAccountDeletionImpact()`: `organizations_deleted` (sole-member organizations,
with names), `organization_memberships_removed` (organizations that survive),
`owned_apps_deleted` / `owned_api_servers_deleted` (`owner_type = 'user'`,
`owner_uid = uid`; both cascade on user deletion). Keep it in step with
`deleteUser()`.

## Lifecycle

1. **Schedule** (`schedule-account-deletion.ts`, after the route checked the
   setting, the account kind and the password): refuse a pending request, refuse
   blockers, spend the per-account request budget, mint the token, insert the row,
   record `user.account_deletion_scheduled`, then send the e-mail (awaited, best
   effort).
2. **E-mail** (`send-account-deletion-scheduled-email.ts`): through
   `sendAndLogUserEmail()` (`email_type: "account_deletion_scheduled"`,
   `source: "user_request"`) and `sendEmailViaMailServer()`. Never throws: a failure
   is captured to the ERRORS table and returns false. On success
   `markAccountDeletionNotificationSent()` sets `notification_sent_at`, only while
   the row still carries that token's digest (a rotated token marks nothing).
3. **Cancel**, either way (`cancel-account-deletion.ts`): `DELETE` the row by uid
   (signed in) or by the token's digest (e-mail link). The delete is the single
   use: two concurrent calls cannot both succeed.
4. **Job** (`process-due-account-deletions.ts`): see below.

## The cancellation token (`cancel-token.ts`)

32 random bytes, base64url; stored as a single unsalted SHA-256 pass (256 bits need
no slow hash and no guessing limit). It is single-use (cancelling deletes the row),
dies with the request, and is **rotated** whenever a new one is minted (the job's
e-mail retry, the test token endpoint): only the newest link works. Never put it in
audit `details` or logs.

## The e-mail (template `account-deletion-scheduled`)

Props are built by `buildAccountDeletionScheduledTemplateProps()` in
`account-deletion-template-props.ts` (pure, unit tested):

- `cancelDeletionUrl`: `<auth server URL>/auth/cancel-account-deletion?token=<token>`.
- `deletionDate`, `requestedAt`: UTC, `"Dec 29, 2026 14:05 UTC"`
  (`formatAccountDeletionEmailDate()`).
- `recipientName` (display name, else first name, else omitted), `accountEmail`
  and `requestedByEmail` (both the account's address), `requestId`,
  `gracePeriodDays`, `daysRemaining` (at send time).
- `requestedByIpAddress`: only when `normalizeClientIp()` accepts it; omitted on
  the job's retries.
- `deletedItems`: always "Sign-in credentials" and "Third-party access"; plus,
  only when non-zero, "Organization memberships", "Organizations you are the only
  member of" and "Applications and API servers you own".
- `legalRetentionNote` (the uid is kept, without personal data), `productName`.
- Subject: `Your <friendly name> account is scheduled for deletion`.

## Endpoints

### `/api/me/account-deletion` (`src/app/api/me/account-deletion/`, `API_TAGS.account`)

One file per method (`get|post|delete.operation.ts`, re-exported by `operation.ts`),
catalogue `operations/account.ts`.

- `GET` — `requireAuth({ schemes: sessionSchemes, delegatedCallers: "refused" })`. 200 `data: AccountDeletionStatus`
  (`enabled`, `grace_period_days`, `request` or null, `blockers`, `impact`; zod
  schemas in `src/lib/api/domain-schemas/account-deletion.ts`, TypeScript shapes and
  error codes in the client-safe `src/lib/account-deletion/types.ts`). Also what the
  page preloads (`loadAccountDeletionStatus()`).
- `POST` — `requireAuth({ schemes: sessionSchemes, delegatedCallers: "refused" })`,
  strict JSON body `{ password }` (1–1024 characters, unknown keys rejected, no
  `lenientContentType`). In order:
  1. body validation (400, by the runtime); no client IP → 400 (`ipRequiredResponse()`);
  2. `ACCOUNT_DELETION_IP_RATE_LIMIT` → 429;
  3. setting off → 403 `account_deletion_disabled`;
  4. service account → 403 `service_account`;
  5. `ACCOUNT_DELETION_PASSWORD_LOCKOUT` spent → 429 (the right password too);
     `UserRegistry.comparePassword()`; wrong → count the failure, 403
     `invalid_password` (403, not 401: the session is valid). Unlike sign-in, a
     match does not upgrade the password hash;
  6. pending request → 409 `account_deletion_already_scheduled`;
  7. blockers → 409 `account_deletion_blocked` with `data.blockers`;
  8. `ACCOUNT_DELETION_REQUEST_RATE_LIMIT` → 429;
  9. insert (a unique violation on `uid` is the 409 of step 6), audit, e-mail;
     200 `data: { request }` (`notification_sent` says whether the e-mail went out).
- `DELETE` — same auth as `POST`, no body. 200, or 404 `account_deletion_not_scheduled`.

Delegated callers (RFC 8693 actors) get 403 `delegated_caller_refused` on every
method, `GET` included: the blockers and the impact name the user's organizations,
which an agent acting for the user has no business reading. The 401 / 403 of all
three are `accountDeletionSessionErrorResponses` (`shared.ts`). The auth server's
session resolvers put the verified token's actor on the principal
(`principalFromRouteGuard()`, `src/lib/api/auth-resolvers/principal-from-route-guard.ts`),
so the refusal holds even though the auth server's own audience never gets delegated
tokens. `delegated-callers.test.ts` pins it.

### `POST /api/auth/account-deletion/cancel` (`API_TAGS.authentication`, catalogue `operations/authentication.ts`)

`publicAccess()`: the token is the credential. Strict JSON `{ token }` (any string of
1–512 characters). Validation 400, then no client IP → 400, then
`ACCOUNT_DELETION_CANCEL_TOKEN_RATE_LIMIT` → 429. 200 on success; one 404
`invalid_account_deletion_cancel_token` for every token that matches no pending
request (unknown, used, rotated, account gone). The e-mail link opens a page whose
button posts the token; a GET changes nothing (mail scanners prefetch links, and see
the CSRF rules in CLAUDE.md).

### The job: `/api/admin/account-deletions/process-due`

`defineScheduledJobOperations()` (`operation.ts`, `route.ts`,
`process-due-handler.ts`; exports `processDueAccountDeletionsViaGet` /
`...ViaPost`; catalogue `operations/admin.ts`): `GET` takes only the cron secret
(Vercel cron `29 5 * * *` in `auth-server/vercel.json`, a host crontab line in
`deploy/README.md`), `POST` only an administrator's session.
`scheduled-job-routes.test.ts` checks that `vercel.json` and the routes agree.

`processDueAccountDeletions()`:

1. Walks the due requests (`scheduled_for <= now`) oldest first, in keyset pages of
   `ACCOUNT_DELETION_JOB_PAGE_SIZE` (50) on `(scheduled_for, request_id)`
   (`listDueAccountDeletionRequests({ now, limit, after })`). The cursor moves past
   every examined request whatever its outcome, so requests that stay pending
   (skipped, failed) never hold newer ones back. The walk stops once
   `MAX_ACCOUNT_DELETIONS_PER_RUN` (100) accounts were deleted (skipped and failed
   requests do not count), `MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN` (1000)
   requests were examined, or the due requests run out. The constants are in
   `policy.ts`; the operation's description states both caps.
2. Per request, one transaction: lock the row (`lockDueAccountDeletionRequest()`,
   `SELECT … FOR UPDATE`) and re-check it still exists and is still due (a
   cancellation that committed first wins; a later one waits for the lock and finds
   the row gone with the account) → `getAccountDeletionSkipReason()` (`skip-reason.ts`:
   account disabled → `account_disabled`, else the first blocker's code) → skip with
   it → `deleteUser(trx, uid)`. A thrown
   error is captured (`captureServerException`), counted in `failed`, and never
   stops the run; the request stays pending.
3. Retries the e-mail (`retry-account-deletion-notifications.ts`) for pending, not
   yet due requests with `notification_sent_at IS NULL` (at most 100, 5 at a time),
   each with a rotated token; skipped entirely, silently, while no mail server is
   configured.

The job **skips disabled accounts** because an administrator's hold wins over the
user's request: disabling an account keeps it as it is, and the job must not delete
it behind the administrator's back. The request stays pending; once the account is
re-enabled, the next run deletes it. The job records no
audit event (the deleted user's rows are removed by the `AUDIT_EVENTS` trigger
anyway).

Response `data`: `deleted_accounts` (`uid`, `request_id`, `scheduled_for`,
`deleted_organizations`), `skipped_accounts` (same plus `reason`: `account_disabled`
| `administrator` | `sole_owner_of_organizations`), `failed`,
`notifications_sent`, `notifications_failed`.

## The daily admin report

`/api/admin/send-daily-report` has a "Scheduled account deletions (N)" section right
after "New sign-ups" (`buildAccountDeletionsSection.ts` in the route folder, with
`buildAccountDeletionsSection.test.ts`; the markup helpers it shares with
`buildReportHtml.ts` are in `reportHtmlHelpers.ts`), left out while nothing is
pending. The data comes from `loadAccountDeletionDailyReport()`
(`load-account-deletion-daily-report.ts`), built on two queries of
`src/lib/auth-db/account-deletion-requests/`: `countPendingAccountDeletionRequests()`
(pending, overdue, requested during the window and still pending, not yet due and
not e-mailed, in one query) and `listPendingAccountDeletionRequests({ due:
"upcoming" | "overdue" })` (joined to `users`, `scheduled_for, request_id` order).

- Stat tiles for those four counts, a "Past their deletion date" table (only when
  something is overdue) and an "Upcoming deletions" table, each listing at most
  `DAILY_REPORT_ACCOUNT_DELETIONS_LIST_LIMIT` (25) requests with a "+N more not
  listed" note.
- Each listed request carries its `hold`: `getAccountDeletionSkipReason()`, the
  job's own rule, so the report says what the job does (an overdue request with a
  hold stays pending until someone acts; an upcoming one "will be held").
- The heading turns red when a listed overdue request is held or an e-mail was not
  accepted (those users have no cancellation link).
- It is a snapshot: cancelled requests and deleted accounts leave no row, so the
  report counts neither (the audit log is not queried: `AUDIT_EVENTS` has no index
  for it).
- The JSON answer carries `account_deletions_pending_count`.

## Rate limits (`rate-limit-configs.ts`)

| Config | Kind | Key | Budget |
| --- | --- | --- | --- |
| `ACCOUNT_DELETION_IP_RATE_LIMIT` | attempt-counted | `ip` | 30 / hour (scheduling attempts) |
| `ACCOUNT_DELETION_PASSWORD_LOCKOUT` | failure-counted | `uid` | 5 wrong passwords / 15 min |
| `ACCOUNT_DELETION_REQUEST_RATE_LIMIT` | attempt-counted | `uid` | 5 / day (each one e-mails the account) |
| `ACCOUNT_DELETION_CANCEL_TOKEN_RATE_LIMIT` | attempt-counted | `ip` | `VERIFY_EMAIL_CONFIRM_RATE_LIMIT`'s (5 / 15 min) |

The password lockout is a budget of its own on purpose: sharing the login lockout
would let a hijacked session lock the owner out of signing in. The cancel limit is
no guessing limit; it bounds the work an anonymous caller can cause.

## Audit events

- `user.account_deletion_scheduled` (a warning event): actor = subject = the user;
  `details: { request_id, scheduled_for, grace_period_days }`.
- `user.account_deletion_cancelled`: `details: { request_id, via }`. `via: "session"`
  has the user as actor and subject; `via: "email_link"` has no actor (nobody is
  signed in) and the user as subject.

## UI

`src/components/AccountDeletion/` (barrel `index.ts` exports the hook, the card, the
banner and `withdrawAccountDeletionWithToken`):

- `useAccountDeletionStatus({ initialData?, enabled? })`: SWR on the one key
  `MY_ACCOUNT_DELETION_ENDPOINT` (`GET /api/me/account-deletion`). Every caller shares
  it, so the card's `mutate()` after a schedule or cancel updates the dashboard banner
  without a reload. `enabled: false` sends no request.
- `account-deletion-requests.ts`: `requestAccountDeletion(password)` (POST),
  `withdrawAccountDeletion()` (DELETE), `withdrawAccountDeletionWithToken(token)` (the
  public cancel). Each returns `{ ok, message, data }` or `{ ok: false, status,
  message, error }`, and the UI shows the endpoint's `message`.
- `AccountDeletionCard`: the `/account/deletion` page. It takes the SSR `preloaded`
  status, with a retry button when loading fails. Without a request it shows
  `AccountDeletionImpactSummary` (what gets deleted, sole-member organizations linked
  to `/orgs/<id>`). Then, if the setting allows it, `AccountDeletionBlockers` (each
  blocker with its way out, organizations linked) and `ScheduleAccountDeletionForm`
  (not shown to administrators, see below); otherwise the "turned off by the administrator" notice. With a request it shows
  `AccountDeletionPendingPanel`, below `AccountDeletionBlockers` in its `pending` form
  when something blocks the request (the job will skip it). Focus moves to the panel heading after scheduling and
  to the password input after cancelling; cancelling also shows a toast.
- `ScheduleAccountDeletionForm`: password input and a destructive "Delete my
  account" submit, disabled while blocked or empty; no extra confirmation dialog.
  The card does not render it at all while a blocker the user cannot resolve
  applies (`hasUnresolvableAccountDeletionBlocker()` in `AccountDeletionBlockers.tsx`:
  `administrator`); with only `sole_owner_of_organizations` it stays, disabled.
  `account_deletion_already_scheduled` / `_blocked` / `_disabled` answers reload the
  status.
- `AccountDeletionBlockers` (`data-testid="account-deletion-blockers"`): each blocker
  with its way out. Its title is "Your account cannot be deleted yet", "You cannot
  delete this account yourself" when `administrator` is among them (nothing in the
  product removes the flag), and "Your account will not be deleted while this
  applies" above a pending request.
- `AccountDeletionPendingPanel`: the deletion date "on or shortly after" (the job runs
  daily) and the days left, whether the e-mail went out, and "Keep my account"
  (DELETE; a 404 reloads the status). `AccountDeletionError` is the inline error of
  both actions.
- `useDeletionDate(scheduled_for)`: date label in the viewer's locale and the days
  left. Both are null during the server render and hydration, filled in on the client.
- `AccountDeletionScheduledBanner`: first of the banners in
  `src/app/(client)/(authenticated)/layout.tsx`, a destructive `Banner` with a link
  to `/account/deletion`. It sends no request without a signed-in user or for a
  service account (`enabled: false`), and renders nothing without a pending request
  or when the lookup fails.

Pages:

- `src/app/(client)/(authenticated)/account/deletion/` (`page.tsx` +
  `account-deletion-page-view.tsx`): `withAuthenticatedServerComponentRouteGuard`
  with `next_href: "/account/deletion"`. It preloads with
  `loadAccountDeletionStatus()`; on failure it reports with `reportServerException`
  and lets the card fetch. `/account` (`auth-dashboard-account-page-view.tsx`) links
  to it from a "Delete account" card that service accounts do not see.
- `src/app/(client)/auth/cancel-account-deletion/` (`page.tsx` +
  `CancelAccountDeletionPageView.tsx`): public. The server reads `?token=` and passes
  it to the view. The page never submits on load; only its "Keep my account" button
  posts the token. The token stays in the URL (nothing rewrites it); every
  response sends `Referrer-Policy: no-referrer` (`src/lib/security-headers/referrer-policy.ts`),
  so it never leaves the page in a `Referer`. Without a token
  the page shows the error state at once. A 404 `invalid_account_deletion_cancel_token`
  is final: the button goes away and the footer link becomes "Sign in to manage it"
  (`/account/deletion`). Other errors keep the button. On success the page
  revalidates the shared SWR key, in case the same browser is signed in.
- `PAGE_TITLES`: `/account/deletion` "Delete account", `/auth/cancel-account-deletion`
  "Keep your account". `/auth/cancel-account-deletion` is in
  `CRAWLER_DISALLOWED_PATH_PREFIXES`; `/account` already covers the other page.

`data-testid`s the E2E specs select by: `manage-account-deletion-link` (on
`/account`), `account-deletion-card`, `account-deletion-password-input`,
`schedule-account-deletion-button`, `account-deletion-blockers`,
`account-deletion-disabled-notice`, `account-deletion-pending-panel`,
`cancel-account-deletion-button`, `account-deletion-error`,
`account-deletion-scheduled-banner`, `account-deletion-scheduled-banner-link`, and on
the public page `confirm-cancel-account-deletion-button`,
`account-deletion-cancelled-message`, `account-deletion-cancel-error`.

## Tests

- Unit: `policy.test.ts`, `account-deletion-template-props.test.ts`,
  `delegated-callers.test.ts` (the route folder: all three methods refuse delegated
  tokens, through the real resolvers),
  `scheduled-job-routes.test.ts`, `routes.test.ts`, `page-titles.test.ts`,
  `crawler-policy.test.ts`, `describe-audit-event.test.ts`, and for the daily report
  `buildAccountDeletionsSection.test.ts` and `buildReportHtml.test.ts`.
- Test-only endpoints (`test` environment only, 404 elsewhere; catalogue
  `operations/test-environment.ts`):
  - `POST /api/test/seed/expire-account-deletion-grace-period` `{ email }`: sets the
    pending request's `scheduled_for` to `Date.now() - 1`; 404 without the user or a
    pending request.
  - `GET /api/test/account-deletion-cancel-token/{email}`: rotates the pending
    request's token and returns it raw (`TestTokenResponse`); 404 without a pending
    request. Leaves `notification_sent_at` alone. The E2E stack has no mail server,
    so this is the only way to a token.
- E2E (`account` suite): `AccountDeletionApi.cy.ts` (sessions required, wrong
  password, schedule / 409 / cancel / 404 with audit events, token cancel once,
  both blockers (the superuser and a promoted user are refused, then deleted by the
  superuser), the job deleting the account and its sole-member organization, the job
  skipping a user promoted during the grace period, only administrators running it)
  and `AccountDeletionPage.cy.ts` (the page, the banner, the public cancel page with
  a valid and an invalid token, an administrator seeing the notice and no form). The new routes are also
  in `misc/UnauthenticatedApiRequests.cy.ts`, `admin/RegularUserAdminApiForbidden.cy.ts`,
  `misc/PageTitles.cy.ts` and `api_contract/AuthServerOpenApiDocument.cy.ts` (which
  pins `delegatedCallers: "refused"` and the documented 403 of all three methods).
  `misc/ReferrerPolicyHeader.cy.ts` pins that the cancellation page (its URL carries
  the token) sends `Referrer-Policy: no-referrer`. The job
  processes every due request in the database: specs only assert about the accounts
  they created.

## Known limits

- The job locks only the request row. A membership or role change that commits
  between its blocker check and `deleteUser()` (for example another member joining an
  organization the user solely owns) is not seen, and the organization can be left
  without an owner. That is the same outcome as an administrator deleting the user.
  The window is narrow.
- The examine cap restarts from the oldest due request on every run. With more than
  `MAX_ACCOUNT_DELETION_REQUESTS_EXAMINED_PER_RUN` requests that stay pending
  (disabled, blocked, failing), later due requests are not reached until enough of
  them are resolved.
- The job's retried e-mails are logged in `USER_EMAIL_LOG` with `source:
  "user_request"`, like the first one; the log does not tell them apart.

## Not built

- No administrator page or handling of other users' pending deletions (the daily
  report only lists them, see above), and no count of cancelled requests or of the
  accounts the job deleted.
- No "account deleted" or "deletion cancelled" e-mail.
- No data export.
- No SDK or package support.
- No MFA step-up when scheduling: the password, the e-mail and the grace period are
  the protection.
