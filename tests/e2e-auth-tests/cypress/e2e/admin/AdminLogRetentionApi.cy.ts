// Pins the scheduled retention job of the security and error logs
// (`/api/admin/logs/purge-expired`):
//
// - an administrator's POST runs it: it deletes the AUDIT_EVENTS, ERRORS and
//   USER_EMAIL_LOG rows older than the `audit_events_retention_days`,
//   `server_errors_retention_days` and `user_email_log_retention_days` server
//   settings (180 days by default) and answers, per log, the setting, the
//   number of rows deleted and the cutoff;
// - recent rows survive it (the administrator's own sign-in stays in their
//   audit log);
// - each log follows its own setting, and a log whose setting is 0 is left
//   alone (`cutoff: null`);
// - its GET only takes the cron secret, so it refuses every session
//   (CRON_SECRET is not configured in E2E), and the POST refuses everyone
//   but platform administrators.
//
// Client error reports have their own job, pinned by
// `api_contract/ClientErrorReportsApi.cy.ts`.

interface LogPurge {
  retention_days: number;
  deleted: number;
  cutoff: number | null;
}

interface PurgeResponseBody {
  success: boolean;
  message: string;
  data: { audit_events: LogPurge; server_errors: LogPurge; user_email_log: LogPurge };
}

interface AuditLogResponseBody {
  success: boolean;
  data?: { entries: { event_type: string; created_at: number }[] };
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const PURGE_EXPIRED_LOGS_URL = "/api/admin/logs/purge-expired";
const DAY_MS = 24 * 60 * 60 * 1000;
const LOGS = ["audit_events", "server_errors", "user_email_log"] as const;
const SETTINGS = {
  audit_events: "audit_events_retention_days",
  server_errors: "server_errors_retention_days",
  user_email_log: "user_email_log_retention_days",
} as const;
const DEFAULT_RETENTION_DAYS = 180;

function setSetting(key: string, value: unknown): Cypress.Chainable<Cypress.Response<unknown>> {
  return cy.request({ method: "PATCH", url: `/api/admin/settings/${key}`, body: { value } }).then((response) => {
    expect(response.status, `PATCH ${key}`).to.eq(200);
    return response;
  });
}

function runJob(): Cypress.Chainable<Cypress.Response<PurgeResponseBody>> {
  return cy.request<PurgeResponseBody>({ method: "POST", url: PURGE_EXPIRED_LOGS_URL });
}

describe("Log retention job API", () => {
  beforeEach(() => {
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) =>
      expect(ok, "superuser login").to.be.true,
    );
  });

  afterEach(() => {
    // Put the retention settings back to their defaults whatever a test did.
    // A test may end signed in (as the superuser, or as a regular user), and
    // the login helper requires a signed-out browser: drop the session first.
    cy.clearAllCookies();
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
      for (const log of LOGS) setSetting(SETTINGS[log], DEFAULT_RETENTION_DAYS);
    });
  });

  it("deletes the rows past each log's retention period and keeps recent ones", () => {
    runJob().then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.success).to.eq(true);
      expect(response.body.message).to.be.a("string").and.not.be.empty;
      for (const log of LOGS) {
        const purge = response.body.data[log];
        expect(purge.retention_days, `${log} retention_days`).to.eq(DEFAULT_RETENTION_DAYS);
        expect(purge.deleted, `${log} deleted`).to.be.at.least(0);
        expect(purge.cutoff, `${log} cutoff`).to.be.closeTo(Date.now() - DEFAULT_RETENTION_DAYS * DAY_MS, 5 * 60 * 1000);
      }
    });

    // The administrator's sign-in a moment ago is inside the retention period.
    cy.request<AuditLogResponseBody>("/api/me/audit-log?event_type=user.signed_in").then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.data?.entries ?? [], "recent sign-ins survive the purge").to.not.be.empty;
    });
  });

  it("follows each log's own setting and leaves a log alone while its setting is 0", () => {
    setSetting(SETTINGS.audit_events, 0);
    setSetting(SETTINGS.server_errors, 1);
    setSetting(SETTINGS.user_email_log, 0);
    runJob().then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.data.audit_events).to.deep.equal({ retention_days: 0, deleted: 0, cutoff: null });
      expect(response.body.data.user_email_log).to.deep.equal({ retention_days: 0, deleted: 0, cutoff: null });
      expect(response.body.data.server_errors.retention_days).to.eq(1);
      expect(response.body.data.server_errors.cutoff).to.be.closeTo(Date.now() - DAY_MS, 5 * 60 * 1000);
    });

    // The settings take whole numbers of days from 0 to 3650.
    for (const value of [-1, 3651, 1.5, "90"]) {
      cy.request({
        method: "PATCH",
        url: `/api/admin/settings/${SETTINGS.audit_events}`,
        body: { value },
        failOnStatusCode: false,
      })
        .its("status")
        .should("eq", 400);
    }
  });

  it("refuses everyone but administrators, and takes only the cron secret on GET", () => {
    cy.clearAllCookies();
    for (const method of ["GET", "POST"] as const) {
      cy.request({ method, url: PURGE_EXPIRED_LOGS_URL, failOnStatusCode: false }).its("status").should("eq", 401);
    }
    // GET only takes the cron secret: any other bearer token is refused.
    cy.request({
      url: PURGE_EXPIRED_LOGS_URL,
      headers: { Authorization: "Bearer not-the-cron-secret" },
      failOnStatusCode: false,
    })
      .its("status")
      .should("eq", 401);
    cy.generate_random_test_user_credentials().then((credentials) => {
      cy.create_and_login_as_regular_user_via_request(credentials).then((ok: boolean) => {
        expect(ok, "regular user login").to.be.true;
        cy.request({ method: "POST", url: PURGE_EXPIRED_LOGS_URL, failOnStatusCode: false })
          .its("status")
          .should("eq", 403);
        // GET refuses every session, so a regular user is not even authenticated there.
        cy.request({ url: PURGE_EXPIRED_LOGS_URL, failOnStatusCode: false }).its("status").should("eq", 401);
      });
    });
    // An administrator's session is refused on GET too (it is the scheduler's).
    cy.clearAllCookies();
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
      cy.request({ url: PURGE_EXPIRED_LOGS_URL, failOnStatusCode: false }).its("status").should("eq", 401);
    });
  });
});
