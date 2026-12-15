// Self-service scheduled account deletion:
//   GET|POST|DELETE /api/me/account-deletion
//   POST            /api/auth/account-deletion/cancel (public: the e-mailed token)
//   GET|POST        /api/admin/account-deletions/process-due (the scheduled job;
//                   its GET only takes the cron secret, its POST an administrator)
// Pins
//   - that every /api/me/account-deletion method needs a session, and that a
//     wrong password is refused (403 `invalid_password`) without scheduling
//     anything,
//   - scheduling (the status shows the request, the audit log records
//     `user.account_deletion_scheduled`), refusing a second request (409),
//     cancelling while signed in (audit `user.account_deletion_cancelled`,
//     via "session") and the 404 for cancelling nothing,
//   - cancelling with the e-mailed token, signed out: the token works once,
//     and a rotated or unknown token answers the same 404,
//   - the blockers: the sole owner of an organization with another member,
//     and every platform administrator (the superuser and a promoted user),
//     cannot schedule (409 `account_deletion_blocked`); another administrator
//     deletes an administrator's account through the admin API,
//   - the job: a request that is not due survives a run; once its grace
//     period ended an administrator's run deletes the account and the
//     organization it was the only member of; a user promoted to
//     administrator during the grace period is skipped (`administrator`) and
//     the request stays pending; regular users cannot run it.
// No mail server is configured in the E2E environment: the scheduling e-mail
// is never delivered, so the cancellation token comes from the test-only
// `GET /api/test/account-deletion-cancel-token/{email}` (which rotates it).
// The job processes every due request in the database: each test only
// asserts about the accounts it created.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();
const ACCOUNT_DELETION_URL = "/api/me/account-deletion";
const CANCEL_WITH_TOKEN_URL = "/api/auth/account-deletion/cancel";
const PROCESS_DUE_URL = "/api/admin/account-deletions/process-due";
const DAY_MS = 24 * 60 * 60 * 1000;

interface User {
  email: string;
  password: string;
  uid: string;
}

interface OrganizationRef {
  organization_id: string;
  organization_name: string;
}

interface AccountDeletionRequestView {
  request_id: string;
  requested_at: number;
  scheduled_for: number;
  grace_period_days: number;
  notification_sent: boolean;
}

type AccountDeletionBlocker =
  | { code: "administrator" }
  | { code: "sole_owner_of_organizations"; organizations: OrganizationRef[] };

interface AccountDeletionStatus {
  enabled: boolean;
  grace_period_days: number;
  request: AccountDeletionRequestView | null;
  blockers: AccountDeletionBlocker[];
  impact: {
    organizations_deleted: OrganizationRef[];
    organization_memberships_removed: number;
    owned_apps_deleted: number;
    owned_api_servers_deleted: number;
  };
}

interface ApiResponseBody<TData = unknown> {
  success: boolean;
  message?: string;
  error?: string;
  data?: TData;
}

interface ProcessDueResult {
  deleted_accounts: Array<{
    uid: string;
    request_id: string;
    scheduled_for: number;
    deleted_organizations: string[];
  }>;
  skipped_accounts: Array<{
    uid: string;
    request_id: string;
    scheduled_for: number;
    reason: "account_disabled" | "administrator" | "sole_owner_of_organizations";
  }>;
  failed: number;
  notifications_sent: number;
  notifications_failed: number;
}

interface AuditLogEntry {
  event_type: string;
  actor: { uid: string | null } | null;
  subject: { uid: string | null } | null;
  details: Record<string, unknown> | null;
}

// Module marker: keeps this spec's top-level interfaces file-scoped.
export {};

/** The signed-in user's uid. */
function currentUid(): Cypress.Chainable<string> {
  return cy
    .request<{ user: { uid: string } }>(`/api/auth/whoami/${AUTH_APP_ID}`)
    .then((response) => response.body.user.uid);
}

/** Registers a fresh regular user via request; they stay signed in. */
function registerAndStaySignedIn(options: { verifyEmail?: boolean } = {}): Cypress.Chainable<User> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy
      .create_and_login_as_regular_user_via_request(credentials)
      .then((ok: boolean) => {
        expect(ok, "registration").to.be.true;
        if (options.verifyEmail) {
          // Joining an organization needs a verified address.
          cy.verify_email_via_request(credentials.email).then((verified: boolean) => {
            expect(verified, "email verified").to.be.true;
          });
        }
        return currentUid();
      })
      .then((uid: string) => cy.wrap<User>({ ...credentials, uid }, { log: false })),
  );
}

function loginAs(user: User): void {
  cy.login_via_request(user.email, user.password).then((ok: boolean) =>
    expect(ok, `login as ${user.email}`).to.be.true,
  );
}

function loginAsSuperuser(): void {
  cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
    if (!ok) throw new Error("Failed to login as superuser");
  });
}

/** Has the (signed-in) superuser make the user a platform administrator. */
function promoteToAdministrator(uid: string): void {
  cy.request({ method: "POST", url: `/api/admin/promote/${uid}` }).its("status").should("eq", 200);
}

/** Has the (signed-in) superuser delete the user: another administrator can delete an administrator. */
function deleteUserAsAdministrator(uid: string): void {
  cy.request({ method: "DELETE", url: `/api/admin/users/${uid}` }).its("status").should("eq", 200);
}

function randomOrganizationId(): string {
  return `e2e-acct-del-${Math.random().toString(36).slice(2, 10)}`;
}

function getStatus(): Cypress.Chainable<AccountDeletionStatus> {
  return cy.request<ApiResponseBody<AccountDeletionStatus>>(ACCOUNT_DELETION_URL).then((response) => {
    expect(response.status).to.eq(200);
    expect(response.body.success).to.eq(true);
    return response.body.data!;
  });
}

function scheduleDeletion(
  password: string,
): Cypress.Chainable<Cypress.Response<ApiResponseBody<{ request?: AccountDeletionRequestView; blockers?: AccountDeletionBlocker[] }>>> {
  return cy.request<ApiResponseBody<{ request?: AccountDeletionRequestView; blockers?: AccountDeletionBlocker[] }>>({
    method: "POST",
    url: ACCOUNT_DELETION_URL,
    body: { password },
    failOnStatusCode: false,
  });
}

function cancelDeletion(): Cypress.Chainable<Cypress.Response<ApiResponseBody>> {
  return cy.request<ApiResponseBody>({
    method: "DELETE",
    url: ACCOUNT_DELETION_URL,
    failOnStatusCode: false,
  });
}

/** Rotates the pending request's cancellation token and returns it raw (test-only endpoint). */
function mintCancelToken(email: string): Cypress.Chainable<string> {
  return cy
    .request<{ success: boolean; token: string }>(
      `/api/test/account-deletion-cancel-token/${encodeURIComponent(email)}`,
    )
    .then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.token).to.be.a("string").and.not.be.empty;
      return response.body.token;
    });
}

function cancelWithToken(token: string): Cypress.Chainable<Cypress.Response<ApiResponseBody>> {
  return cy.request<ApiResponseBody>({
    method: "POST",
    url: CANCEL_WITH_TOKEN_URL,
    body: { token },
    failOnStatusCode: false,
  });
}

function myAuditEvents(event_type: string): Cypress.Chainable<AuditLogEntry[]> {
  return cy
    .request<ApiResponseBody<{ entries: AuditLogEntry[] }>>(`/api/me/audit-log?event_type=${event_type}`)
    .then((response) => {
      expect(response.status).to.eq(200);
      return response.body.data?.entries ?? [];
    });
}

function runJobAsAdmin(): Cypress.Chainable<ProcessDueResult> {
  return cy
    .request<ApiResponseBody<ProcessDueResult>>({ method: "POST", url: PROCESS_DUE_URL })
    .then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.success).to.eq(true);
      return response.body.data!;
    });
}

describe("Account deletion API", () => {
  it("needs a session for every method", () => {
    cy.clearAllCookies();
    for (const method of ["GET", "POST", "DELETE"] as const) {
      cy.request({
        method,
        url: ACCOUNT_DELETION_URL,
        body: method === "POST" ? { password: "irrelevant-password" } : undefined,
        failOnStatusCode: false,
      })
        .its("status")
        .should("eq", 401);
    }
  });

  it("refuses a wrong password, schedules with the right one and cancels while signed in", () => {
    registerAndStaySignedIn().then((user) => {
      getStatus().then((status) => {
        expect(status.enabled).to.eq(true);
        expect(status.grace_period_days).to.be.a("number").and.be.greaterThan(0);
        expect(status.request).to.eq(null);
        expect(status.blockers).to.deep.eq([]);
        expect(status.impact.organizations_deleted).to.deep.eq([]);
      });

      scheduleDeletion(`${user.password}-wrong`).then((response) => {
        expect(response.status).to.eq(403);
        expect(response.body.success).to.eq(false);
        expect(response.body.error).to.eq("invalid_password");
      });
      getStatus().its("request").should("eq", null);

      scheduleDeletion(user.password).then((response) => {
        expect(response.status).to.eq(200);
        expect(response.body.success).to.eq(true);
        const request = response.body.data!.request!;
        expect(request.request_id).to.be.a("string").and.not.be.empty;
        expect(request.requested_at).to.be.closeTo(Date.now(), 5 * 60 * 1000);
        expect(request.grace_period_days).to.be.a("number").and.be.greaterThan(0);
        expect(request.scheduled_for).to.be.closeTo(
          request.requested_at + request.grace_period_days * DAY_MS,
          60 * 1000,
        );
        // No mail server in the E2E environment: only the type is pinned.
        expect(request.notification_sent).to.be.a("boolean");

        getStatus().then((status) => {
          expect(status.request?.request_id).to.eq(request.request_id);
          expect(status.request?.scheduled_for).to.eq(request.scheduled_for);
        });

        myAuditEvents("user.account_deletion_scheduled").then((entries) => {
          expect(entries).to.have.length(1);
          const [entry] = entries;
          expect(entry!.actor?.uid).to.eq(user.uid);
          expect(entry!.subject?.uid).to.eq(user.uid);
          expect(entry!.details).to.deep.include({
            request_id: request.request_id,
            scheduled_for: request.scheduled_for,
            grace_period_days: request.grace_period_days,
          });
        });

        scheduleDeletion(user.password).then((again) => {
          expect(again.status).to.eq(409);
          expect(again.body.error).to.eq("account_deletion_already_scheduled");
        });
        // Still the first request
        getStatus().its("request.request_id").should("eq", request.request_id);

        cancelDeletion().then((cancelled) => {
          expect(cancelled.status).to.eq(200);
          expect(cancelled.body.success).to.eq(true);
        });
        getStatus().its("request").should("eq", null);

        myAuditEvents("user.account_deletion_cancelled").then((entries) => {
          expect(entries).to.have.length(1);
          expect(entries[0]!.subject?.uid).to.eq(user.uid);
          expect(entries[0]!.details).to.deep.include({ request_id: request.request_id, via: "session" });
        });

        cancelDeletion().then((again) => {
          expect(again.status).to.eq(404);
          expect(again.body.success).to.eq(false);
          expect(again.body.error).to.eq("account_deletion_not_scheduled");
        });
      });
      cy.logout_via_request();
    });
  });

  it("cancels with the e-mailed token once, signed out", () => {
    registerAndStaySignedIn().then((user) => {
      scheduleDeletion(user.password).then((response) => {
        expect(response.status).to.eq(200);
        const request_id: string = response.body.data!.request!.request_id;

        // Each mint rotates the token: the first one stops working.
        mintCancelToken(user.email).then((rotatedAway: string) => {
          mintCancelToken(user.email).then((token: string) => {
            expect(token).to.not.eq(rotatedAway);
            cy.logout_via_request();
            cy.clearAllCookies();
            // The cancel endpoint's per-IP budget is shared with the rest of the run.
            cy.reset_rate_limit();

            cancelWithToken("not-a-real-account-deletion-cancel-token").then((unknown) => {
              expect(unknown.status).to.eq(404);
              expect(unknown.body.success).to.eq(false);
              expect(unknown.body.error).to.eq("invalid_account_deletion_cancel_token");
            });
            cancelWithToken(rotatedAway).then((rotated) => {
              expect(rotated.status).to.eq(404);
              expect(rotated.body.error).to.eq("invalid_account_deletion_cancel_token");
            });

            cancelWithToken(token).then((cancelled) => {
              expect(cancelled.status).to.eq(200);
              expect(cancelled.body.success).to.eq(true);
            });
            cancelWithToken(token).then((used) => {
              expect(used.status).to.eq(404);
              expect(used.body.error).to.eq("invalid_account_deletion_cancel_token");
            });

            loginAs(user);
            getStatus().its("request").should("eq", null);
            myAuditEvents("user.account_deletion_cancelled").then((entries) => {
              expect(entries).to.have.length(1);
              const [entry] = entries;
              // Nobody was signed in: no actor, the account is the subject.
              expect(entry!.actor?.uid ?? null).to.eq(null);
              expect(entry!.subject?.uid).to.eq(user.uid);
              expect(entry!.details).to.deep.include({ request_id, via: "email_link" });
              expect(JSON.stringify(entry!.details)).to.not.include(token);
            });
            cy.logout_via_request();
          });
        });
      });
    });
  });

  it("refuses the sole owner of an organization with another member", () => {
    const organization_id = randomOrganizationId();
    const organization_name = `Account deletion blocker ${organization_id}`;
    registerAndStaySignedIn({ verifyEmail: true }).then((member) => {
      cy.logout_via_request();
      registerAndStaySignedIn().then((owner) => {
        cy.create_organization_via_request({ organization_id, name: organization_name });
        cy.logout_via_request();

        loginAsSuperuser();
        cy.request({
          method: "POST",
          url: `/api/organizations/${organization_id}/members`,
          body: { input_mode: "email", identifier: member.email },
        })
          .its("status")
          .should("eq", 201);
        cy.logout_via_request();

        loginAs(owner);
        getStatus().then((status) => {
          const blocker = status.blockers.find((b) => b.code === "sole_owner_of_organizations");
          expect(blocker, "sole owner blocker").to.not.eq(undefined);
          if (blocker?.code === "sole_owner_of_organizations") {
            expect(blocker.organizations).to.deep.include({ organization_id, organization_name });
          }
          // The organization survives the account: it is not in the impact summary.
          expect(status.impact.organizations_deleted.map((o) => o.organization_id)).to.not.include(
            organization_id,
          );
        });
        scheduleDeletion(owner.password).then((response) => {
          expect(response.status).to.eq(409);
          expect(response.body.success).to.eq(false);
          expect(response.body.error).to.eq("account_deletion_blocked");
          const codes = (response.body.data?.blockers ?? []).map((b) => b.code);
          expect(codes).to.include("sole_owner_of_organizations");
        });
        getStatus().its("request").should("eq", null);
        cy.logout_via_request();
      });
    });
  });

  it("refuses platform administrators", () => {
    loginAsSuperuser();
    getStatus().then((status) => {
      expect(status.blockers.map((b) => b.code)).to.include("administrator");
    });
    scheduleDeletion(Cypress.env("PRIVATE_SUPERUSER_PASSWORD") as string).then((response) => {
      expect(response.status).to.eq(409);
      expect(response.body.error).to.eq("account_deletion_blocked");
      expect((response.body.data?.blockers ?? []).map((b) => b.code)).to.include("administrator");
    });
    getStatus().its("request").should("eq", null);
    cy.logout_via_request();
  });

  it("refuses an administrator even while other administrators exist", () => {
    registerAndStaySignedIn().then((user) => {
      cy.logout_via_request();
      loginAsSuperuser();
      promoteToAdministrator(user.uid);
      cy.logout_via_request();

      loginAs(user);
      getStatus().then((status) => {
        expect(status.blockers).to.deep.eq([{ code: "administrator" }]);
      });
      scheduleDeletion(user.password).then((response) => {
        expect(response.status).to.eq(409);
        expect(response.body.success).to.eq(false);
        expect(response.body.error).to.eq("account_deletion_blocked");
        expect(response.body.data?.blockers).to.deep.eq([{ code: "administrator" }]);
      });
      getStatus().its("request").should("eq", null);
      cy.logout_via_request();

      loginAsSuperuser();
      deleteUserAsAdministrator(user.uid);
      cy.logout_via_request();
    });
  });

  it("skips a user promoted to administrator during the grace period", () => {
    registerAndStaySignedIn().then((user) => {
      scheduleDeletion(user.password).then((response) => {
        expect(response.status).to.eq(200);
        const request_id: string = response.body.data!.request!.request_id;
        cy.logout_via_request();

        loginAsSuperuser();
        promoteToAdministrator(user.uid);
        cy.logout_via_request();

        cy.request({
          method: "POST",
          url: "/api/test/seed/expire-account-deletion-grace-period",
          body: { email: user.email },
        })
          .its("status")
          .should("eq", 200);

        loginAsSuperuser();
        runJobAsAdmin().then((result) => {
          expect(result.deleted_accounts.map((a) => a.uid)).to.not.include(user.uid);
          const skipped = result.skipped_accounts.find((a) => a.uid === user.uid);
          expect(skipped, "skipped account").to.not.eq(undefined);
          expect(skipped!.reason).to.eq("administrator");
          expect(skipped!.request_id).to.eq(request_id);
        });
        cy.logout_via_request();

        // The account is kept and the request stays pending, blocked.
        loginAs(user);
        getStatus().then((status) => {
          expect(status.request?.request_id).to.eq(request_id);
          expect(status.blockers.map((b) => b.code)).to.include("administrator");
        });
        cy.logout_via_request();

        loginAsSuperuser();
        deleteUserAsAdministrator(user.uid);
        cy.logout_via_request();
      });
    });
  });

  it("deletes the account and its sole-member organization once the grace period ended", () => {
    const organization_id = randomOrganizationId();
    const organization_name = `Account deletion impact ${organization_id}`;
    registerAndStaySignedIn().then((user) => {
      cy.create_organization_via_request({ organization_id, name: organization_name });
      getStatus().then((status) => {
        // The user is the only member: not a blocker, deleted with the account.
        expect(status.blockers).to.deep.eq([]);
        expect(status.impact.organizations_deleted).to.deep.include({ organization_id, organization_name });
      });
      scheduleDeletion(user.password).then((response) => {
        expect(response.status).to.eq(200);
        const request_id: string = response.body.data!.request!.request_id;
        cy.logout_via_request();

        // Not due yet: a run leaves it alone.
        loginAsSuperuser();
        runJobAsAdmin().then((result) => {
          expect(result.deleted_accounts.map((a) => a.uid)).to.not.include(user.uid);
          expect(result.skipped_accounts.map((a) => a.uid)).to.not.include(user.uid);
        });
        cy.logout_via_request();

        loginAs(user);
        getStatus().its("request.request_id").should("eq", request_id);
        cy.logout_via_request();

        cy.request<{ success: boolean; scheduled_for: number }>({
          method: "POST",
          url: "/api/test/seed/expire-account-deletion-grace-period",
          body: { email: user.email },
        }).then((expired) => {
          expect(expired.status).to.eq(200);
          expect(expired.body.scheduled_for).to.be.lessThan(Date.now() + 60 * 1000);
        });

        loginAsSuperuser();
        runJobAsAdmin().then((result) => {
          const deleted = result.deleted_accounts.find((a) => a.uid === user.uid);
          expect(deleted, "deleted account").to.not.eq(undefined);
          expect(deleted!.request_id).to.eq(request_id);
          expect(deleted!.deleted_organizations).to.include(organization_id);
          expect(result.skipped_accounts.map((a) => a.uid)).to.not.include(user.uid);
        });
        cy.request<ApiResponseBody<{ organizations: Array<{ organization_id: string }> }>>("/api/organizations").then(
          (response) => {
            expect(response.status).to.eq(200);
            const ids = (response.body.data?.organizations ?? []).map((o) => o.organization_id);
            expect(ids).to.not.include(organization_id);
          },
        );
        // A second run finds nothing more to do for this account.
        runJobAsAdmin().then((result) => {
          expect(result.deleted_accounts.map((a) => a.uid)).to.not.include(user.uid);
        });
        cy.logout_via_request();

        cy.login_via_request(user.email, user.password).then((ok: boolean) => {
          expect(ok, "sign-in to the deleted account").to.be.false;
        });
      });
    });
  });

  it("lets only administrators run the job", () => {
    registerAndStaySignedIn().then(() => {
      cy.request<ApiResponseBody>({ method: "POST", url: PROCESS_DUE_URL, failOnStatusCode: false }).then(
        (response) => {
          expect(response.status).to.eq(403);
          expect(response.body.success).to.eq(false);
        },
      );
      cy.logout_via_request();
    });
    loginAsSuperuser();
    // GET belongs to the scheduled job (cron secret only)
    cy.request({ method: "GET", url: PROCESS_DUE_URL, failOnStatusCode: false }).its("status").should("eq", 401);
    cy.logout_via_request();
  });
});
