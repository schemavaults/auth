// Pins the anonymized log counts (`/api/admin/logs/roll-up` and
// `/api/admin/logs/rollups`):
//
// - an administrator's POST runs the roll-up job and answers, per log
//   (audit_events, server_errors, user_email_log, client_errors), what it
//   rolled up; today's rows wait for the day to end, so a fresh database
//   has nothing to roll up yet;
// - while `log_rollups_enabled` is off the job does nothing;
// - the push is skipped without a sync URL, and without
//   PRIVATE_LOG_ROLLUP_SYNC_SECRET (unset in E2E) even with one;
// - the settings refuse a minimum group size under 2 and a sync URL that is
//   not https or carries credentials;
// - the export takes a range of at most 366 UTC days;
// - the job's GET only takes the cron secret, and both endpoints refuse
//   everyone but platform administrators.
//
// The counting itself (dimensions, small-group suppression) is unit tested
// in `auth-server/src/lib/log-rollups/`.

interface LogRollUp {
  days: number;
  rows_read: number;
  first_day: string | null;
  last_day: string | null;
  more_pending: boolean;
}

interface RollUpResponseBody {
  success: boolean;
  message: string;
  data: {
    enabled: boolean;
    min_group_size: number;
    logs: Record<(typeof LOGS)[number], LogRollUp>;
    sync: { skipped: string | null; pushed: number; failed: unknown; more_pending: boolean };
  };
}

interface RollupsResponseBody {
  success: boolean;
  data?: { days: { log: string; day: string; rows: { dimensions: Record<string, unknown>; events: number; people: number | null }[] }[] };
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const ROLL_UP_URL = "/api/admin/logs/roll-up";
const ROLLUPS_URL = "/api/admin/logs/rollups";
const LOGS = ["audit_events", "server_errors", "user_email_log", "client_errors"] as const;
const DEFAULTS = { log_rollups_enabled: true, log_rollup_min_group_size: 5, log_rollup_sync_url: "" } as const;

function setSetting(key: string, value: unknown): Cypress.Chainable<Cypress.Response<unknown>> {
  return cy.request({ method: "PATCH", url: `/api/admin/settings/${key}`, body: { value } }).then((response) => {
    expect(response.status, `PATCH ${key}`).to.eq(200);
    return response;
  });
}

function runJob(): Cypress.Chainable<Cypress.Response<RollUpResponseBody>> {
  return cy.request<RollUpResponseBody>({ method: "POST", url: ROLL_UP_URL });
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

describe("Log roll-up API", () => {
  beforeEach(() => {
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) =>
      expect(ok, "superuser login").to.be.true,
    );
  });

  afterEach(() => {
    // Put the settings back whatever a test did (signed out first: the login helper needs it).
    cy.clearAllCookies();
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
      for (const [key, value] of Object.entries(DEFAULTS)) setSetting(key, value);
    });
  });

  it("rolls up the finished days of each log and skips the push without a sync URL", () => {
    runJob().then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.success).to.eq(true);
      expect(response.body.data.enabled).to.eq(true);
      expect(response.body.data.min_group_size).to.eq(5);
      expect(Object.keys(response.body.data.logs).sort()).to.deep.equal([...LOGS].sort());
      const today = utcDay(Date.now());
      for (const log of LOGS) {
        const summary = response.body.data.logs[log];
        expect(summary.days, `${log} days`).to.be.at.least(0);
        // Today is never rolled up: it has not ended.
        if (summary.last_day !== null) expect(summary.last_day < today, `${log} last_day`).to.be.true;
      }
      expect(response.body.data.sync.skipped).to.eq("no_sync_url");
    });

    // A second run finds nothing new.
    runJob().then((response) => {
      for (const log of LOGS) expect(response.body.data.logs[log].days, `${log} days`).to.eq(0);
    });
  });

  it("does nothing while roll-ups are off, and skips the push without the signing secret", () => {
    setSetting("log_rollups_enabled", false);
    runJob().then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.data.enabled).to.eq(false);
      for (const log of LOGS) expect(response.body.data.logs[log].days).to.eq(0);
    });

    setSetting("log_rollups_enabled", true);
    // Never contacted: the push is refused before any request without PRIVATE_LOG_ROLLUP_SYNC_SECRET.
    setSetting("log_rollup_sync_url", "https://rollups.invalid/ingest");
    runJob().then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.data.sync.skipped).to.eq("missing_secret");
      expect(response.body.data.sync.pushed).to.eq(0);
    });
  });

  it("validates the roll-up settings", () => {
    for (const value of [1, 0, 1001, 2.5, "5"]) {
      cy.request({ method: "PATCH", url: "/api/admin/settings/log_rollup_min_group_size", body: { value }, failOnStatusCode: false })
        .its("status")
        .should("eq", 400);
    }
    for (const value of ["http://example.com/rollups", "https://user:pw@example.com/rollups", "not a url"]) {
      cy.request({ method: "PATCH", url: "/api/admin/settings/log_rollup_sync_url", body: { value }, failOnStatusCode: false })
        .its("status")
        .should("eq", 400);
    }
    setSetting("log_rollup_min_group_size", 10);
    setSetting("log_rollup_sync_url", "https://example.com/rollups");
  });

  it("exports the rollups of a range of days", () => {
    runJob();
    const to = utcDay(Date.now());
    const from = utcDay(Date.now() - 30 * 24 * 60 * 60 * 1000);
    cy.request<RollupsResponseBody>(`${ROLLUPS_URL}?from=${from}&to=${to}`).then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body.data?.days).to.be.an("array");
      for (const day of response.body.data?.days ?? []) {
        expect(LOGS as readonly string[]).to.include(day.log);
        for (const row of day.rows) {
          expect(row.events).to.be.greaterThan(0);
          // Never a group smaller than the minimum, other than the day's remainder (people null).
          if (row.people !== null && row.people > 0) expect(row.people).to.be.at.least(2);
        }
      }
    });
    cy.request(`${ROLLUPS_URL}?from=${from}&to=${to}&log=audit_events`).its("status").should("eq", 200);

    for (const query of [`from=${to}&to=${from}`, "from=2024-01-01&to=2025-12-31", "from=2026-02-30&to=2026-03-01", `from=${from}&to=${to}&log=traces`]) {
      cy.request({ url: `${ROLLUPS_URL}?${query}`, failOnStatusCode: false }).its("status").should("eq", 400);
    }
  });

  it("refuses everyone but administrators, and takes only the cron secret on the job's GET", () => {
    cy.clearAllCookies();
    for (const method of ["GET", "POST"] as const) {
      cy.request({ method, url: ROLL_UP_URL, failOnStatusCode: false }).its("status").should("eq", 401);
    }
    cy.request({ url: `${ROLLUPS_URL}?from=2026-01-01&to=2026-01-02`, failOnStatusCode: false }).its("status").should("eq", 401);
    cy.generate_random_test_user_credentials().then((credentials) => {
      cy.create_and_login_as_regular_user_via_request(credentials).then((ok: boolean) => {
        expect(ok, "regular user login").to.be.true;
        cy.request({ method: "POST", url: ROLL_UP_URL, failOnStatusCode: false }).its("status").should("eq", 403);
        cy.request({ url: `${ROLLUPS_URL}?from=2026-01-01&to=2026-01-02`, failOnStatusCode: false })
          .its("status")
          .should("eq", 403);
      });
    });
    cy.clearAllCookies();
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
      cy.request({ url: ROLL_UP_URL, failOnStatusCode: false }).its("status").should("eq", 401);
    });
  });
});
