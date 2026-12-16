---
name: audit-log
description: The user and organization audit logs of the auth server — the `AUDIT_EVENTS` table (migration 00054, with the triggers that detach a deleted organization's rows and delete a deleted user's), `recordAuditEvent()` and the event type list (`auth-server/src/lib/audit-log/`), which handlers record which event, `GET /api/me/audit-log` and `GET /api/organizations/{organization_id}/audit-log` (cursor pagination, who may read them, when `ip_address` / `user_agent` are returned), the `/account/audit-log` and `/orgs/{organization_id}/audit-log` pages (`AuditLogCard`), and the retention period (`audit_events_retention_days`, applied by the daily `/api/admin/logs/purge-expired` job). Use when adding or changing a security-relevant action (it probably needs an event), adding an event type, or touching the audit log endpoints, pages or table.
---

# Audit logs

## What is recorded, and where

- `AUDIT_EVENTS` (migration `00054-audit-events-table.ts`, types in `src/lib/auth-db/audit-events/`): one row per security-relevant action.
  - `actor_uid` / `actor_email`: who did it. Both NULL when nobody was signed in (a refused sign-in, a password reset link, an account deletion cancelled with its e-mailed link) or the server did it (the MFA enforcement job).
  - `subject_uid` / `subject_email`: the account the event is about, when there is one. May be the actor.
  - `organization_id`: puts the row in that organization's log.
  - `client_app_id`, `ip_address`, `user_agent`, `details` (JSONB, event-specific).
- The e-mail columns are the addresses at the time. They keep a row readable after the account's address changes or the account is deleted (the uid columns are then set to NULL by their foreign keys).
- `src/lib/audit-log/event-types.ts` lists every event (`user.*`, `organization.*`). It is client-safe.

## Recording an event

Call `recordAuditEvent(db, { event_type, actor, subject, organization_id, client_app_id, request, details })` from `src/lib/audit-log/record-audit-event.ts` once the action has succeeded (or, for `*_failed` events, was refused).

- It never throws: a failed insert is captured to the ERRORS table (`op_name: "recordAuditEvent"`) and the action still succeeds. Always `await` it, because the request's database handle is released once the response is produced.
- `request` is anything with `headers`: `ctx.request` in an operation handler, the `NextRequest` in the legacy `handle_*.ts` handlers. The address comes from `extractClientIp()`.
- Pass a party's `email` when it is at hand (`actor: user` works for `ctx.auth.user`); otherwise it is looked up.
- A party may be an e-mail address without an account (`subject: { email }`): an invitation made out to an address names nobody's account, and no account is looked up for it. Such a row is in no user's own log.
- Do not pass a transaction that may still roll back, unless the event should roll back with it.
- Never put secrets, codes or tokens in `details`.
- `ip_address` only ever holds a syntactically valid IPv4 / IPv6 address (`normalizeClientIp()` in `client-ip.ts`); anything else in the proxy headers is stored as NULL. Where no proxy overwrites `X-Real-IP` / `X-Forwarded-For`, they are whatever the caller sent, and the value is later shown to the account's owner.
- **Timing:** on a branch an unauthenticated caller could time to learn something, use `recordAuditEventAfterResponse(options)` (`record-audit-event-after-response.ts`) instead. It builds the row at once and writes it after the response is sent (Next.js `after()`), on a database handle of its own. The wrong-password branch of `handle_login.ts` uses it so that it takes as long as the unknown-email branch, which records nothing; an awaited write there would reveal which e-mail addresses have an account. It looks no address up, so pass each party's `email`.
- Skip no-ops: revoking an authorization that did not exist, or saving unchanged settings, is not an event.

### Adding an event type

1. Add it to `auditEventTypes` in `event-types.ts`.
2. Add its label and sentence in `describe-audit-event.ts` (the `Record` and the `switch` fail to compile until you do), and its icon in `src/components/AuditLog/AuditLogTimelineItem.tsx`.
3. Record it in the handler.
4. `describe-audit-event.test.ts` checks that every type has a label and a sentence.

`event_type` is TEXT without a CHECK constraint, so a new type needs no migration.

## Reading the logs

| | `GET /api/me/audit-log` | `GET /api/organizations/{organization_id}/audit-log` |
| --- | --- | --- |
| Lists | rows where the caller is the actor or the subject | rows with that `organization_id` |
| May read | the signed-in user | organization owners and platform administrators (members get 403) |
| `ip_address` / `user_agent` | only on the caller's own requests, and on events nobody was signed in for (a refused sign-in to their account) | never |

- Both take `limit` (default 25, at most 100), `cursor` (the previous page's `next_cursor`) and `event_type`. Rows are ordered newest first by `(created_at, audit_event_id)`.
- `toAuditLogEntry()` in `to-audit-log-entry.ts` applies the redaction rule; the address of a request belongs to the person who made it, so never return it to anyone else.
- It also redacts the invitee of an invitation (`invitee-redaction.ts`). The invitation events record how the invitation named its invitee in `details.invitee_identified_by` (`"uid"` or `"email"`; rows without it count as `"uid"`), and everyone but the invitee themselves sees that half only: a user id without the account's e-mail address, or an address without a user id. This covers the invitee as subject of `organization.invitation_sent` / `invitation_revoked` and as actor and subject of `invitation_declined`, in the organization's log and in the inviter's own. `invitation_accepted` is not redacted: the member list shows a member's user id and address to the same people. Give any new event about an invitee the same treatment (`INVITEE_ROLES`).
- The pages (`src/app/(client)/(authenticated)/account/audit-log/`, `.../orgs/[organization_id]/audit-log/`) preload the first page with `loadFirstAuditLogPage()` and render `AuditLogCard` (`src/components/AuditLog/`), which loads older pages with `useSWRInfinite`. The organization page repeats the endpoint's owner / administrator check.

## Deleted users and organizations

Both are handled by triggers in the migration, so every deletion path is covered:

- **Organization deleted:** its rows are detached (`organization_id` moves into `details.organization_id`). Organization ids are chosen by users and can be claimed again; a later organization of the same id must not see its predecessor's log. Detached rows stay in the logs of the users they name.
- **User deleted:** rows outside any organization's log that name no other remaining account are deleted. Rows that also name someone else, or belong to an organization's log, are kept with the deleted uid set to NULL.

## Retention

Events are deleted once they are older than the `audit_events_retention_days` server setting (default 180 days, the
period the privacy policy gives for security logs; 0 keeps them; editable on `/admin/settings`). The daily scheduled
job `GET`/`POST /api/admin/logs/purge-expired` (`src/app/api/admin/logs/purge-expired/`, `src/lib/log-retention/`,
`deleteAuditEventsBefore()` in `src/lib/auth-db/audit-events/`) applies it together with the retention of `ERRORS`
(`server_errors_retention_days`) and `USER_EMAIL_LOG` (`user_email_log_retention_days`). It deletes by `created_at`
alone, from every user's and organization's log alike, so a user's or an organization's older history goes too;
the deletion triggers above still apply before then. The job records nothing in the audit log.

## Tests

- Unit: `src/lib/audit-log/*.test.ts` (row building, redaction, cursors, wording).
- E2E: `organizations/AuditLogApi.cy.ts` (who may read, redaction, pagination, the reused organization id), `organizations/InvitationAccountEnumeration.cy.ts` (invitation events name the invitee only as the invitation did) and `account/AccountAuditLogPage.cy.ts`. The retention job: `src/lib/log-retention/*.test.ts`, `src/app/api/admin/logs/purge-expired/purge-handler.test.ts` and `admin/AdminLogRetentionApi.cy.ts`.

### Service accounts in an organization's log

`organization.service_account_added` / `organization.service_account_removed` are recorded by `PUT` / `DELETE /api/apps/{app_id}/service-account/organization-membership` (see the `client-credentials-grant` skill): `subject` is the app's service account, `client_app_id` and `details.app_id` the app, `details.role` (always `member`) on additions. Saving the membership a service account already has records nothing, and neither does removing one from an app no organization owns any more (the membership had no effect). Removing the service account itself, which clears its membership, records no event yet.

## Not built yet

- No administrator view of another user's log.
- App and API server management (secrets, callback URLs, scopes) records no events yet.
