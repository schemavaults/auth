// The account deletion pages:
//   - /account/deletion (linked from /account): a wrong password shows an
//     inline error; the right one schedules the deletion, which shows the
//     pending panel and the dashboard banner (linking back to the page);
//     "Keep my account" cancels it and both go away,
//   - /auth/cancel-account-deletion?token=… (public, the e-mailed link):
//     opening it changes nothing until its button is pressed, which cancels
//     the deletion; an invalid token shows an error,
//   - an administrator sees that administrators cannot delete their own
//     account, and no form to schedule the deletion.
// No mail server is configured in the E2E environment, so the token comes
// from the test-only `GET /api/test/account-deletion-cancel-token/{email}`.

const ACCOUNT_DELETION_URL = "/api/me/account-deletion";

interface User {
  email: string;
  password: string;
}

interface AccountDeletionStatusBody {
  success: boolean;
  data?: { request: { request_id: string; scheduled_for: number } | null };
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

/** Registers a fresh regular user via request; they stay signed in. */
function registerAndStaySignedIn(): Cypress.Chainable<User> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy.create_and_login_as_regular_user_via_request(credentials).then((ok: boolean) => {
      expect(ok, "registration").to.be.true;
      return cy.wrap<User>(credentials, { log: false });
    }),
  );
}

function pendingRequestId(): Cypress.Chainable<string | null> {
  return cy.request<AccountDeletionStatusBody>(ACCOUNT_DELETION_URL).then((response) => {
    expect(response.status).to.eq(200);
    return cy.wrap<string | null>(response.body.data?.request?.request_id ?? null, { log: false });
  });
}

function scheduleDeletionViaRequest(password: string): void {
  cy.request({ method: "POST", url: ACCOUNT_DELETION_URL, body: { password } })
    .its("status")
    .should("eq", 200);
}

/** Rotates the pending request's cancellation token and returns it raw (test-only endpoint). */
function mintCancelToken(email: string): Cypress.Chainable<string> {
  return cy
    .request<{ token: string }>(`/api/test/account-deletion-cancel-token/${encodeURIComponent(email)}`)
    .then((response) => {
      expect(response.status).to.eq(200);
      return response.body.token;
    });
}

describe("Account deletion page", () => {
  it("schedules the deletion with the password and keeps the account again", () => {
    registerAndStaySignedIn().then((user) => {
      cy.visit("/account");
      cy.wait_for_page_hydration();
      cy.get('[data-testid="account-deletion-scheduled-banner"]').should("not.exist");
      cy.get('[data-testid="manage-account-deletion-link"]').scrollIntoView().click();
      cy.location("pathname").should("eq", "/account/deletion");
      cy.title().should("match", /^Delete account \| .+$/);
      cy.wait_for_page_hydration();

      cy.get('[data-testid="account-deletion-card"]').should("be.visible");
      cy.get('[data-testid="account-deletion-pending-panel"]').should("not.exist");
      cy.get('[data-testid="account-deletion-blockers"]').should("not.exist");

      // A wrong password is refused inline and schedules nothing.
      cy.intercept({ method: "POST", url: `**${ACCOUNT_DELETION_URL}`, times: 1 }).as("scheduleWrongPassword");
      cy.get('[data-testid="account-deletion-password-input"]').scrollIntoView().type(`${user.password}-wrong`);
      cy.get('[data-testid="schedule-account-deletion-button"]').should("not.be.disabled").click();
      cy.wait("@scheduleWrongPassword").its("response.statusCode").should("eq", 403);
      cy.get('[data-testid="account-deletion-error"]').should("be.visible");
      cy.get('[data-testid="account-deletion-pending-panel"]').should("not.exist");

      cy.intercept({ method: "POST", url: `**${ACCOUNT_DELETION_URL}`, times: 1 }).as("schedule");
      cy.get('[data-testid="account-deletion-password-input"]').clear().type(user.password);
      cy.get('[data-testid="schedule-account-deletion-button"]').should("not.be.disabled").click();
      cy.wait("@schedule").its("response.statusCode").should("eq", 200);

      cy.get('[data-testid="account-deletion-pending-panel"]').should("be.visible");
      // The banner sits above the page content, scrolled out of view by now.
      cy.get('[data-testid="account-deletion-scheduled-banner"]').scrollIntoView().should("be.visible");
      pendingRequestId().should("be.a", "string");

      // The banner shows on every dashboard page and links back to the page.
      cy.visit("/account");
      cy.wait_for_page_hydration();
      cy.get('[data-testid="account-deletion-scheduled-banner"]').should("be.visible");
      cy.get('[data-testid="account-deletion-scheduled-banner-link"]').click();
      cy.location("pathname").should("eq", "/account/deletion");
      cy.wait_for_page_hydration();

      cy.intercept({ method: "DELETE", url: `**${ACCOUNT_DELETION_URL}`, times: 1 }).as("cancel");
      cy.get('[data-testid="account-deletion-pending-panel"]').should("be.visible");
      cy.get('[data-testid="cancel-account-deletion-button"]').scrollIntoView().click();
      cy.wait("@cancel").its("response.statusCode").should("eq", 200);

      cy.get('[data-testid="account-deletion-pending-panel"]').should("not.exist");
      cy.get('[data-testid="account-deletion-scheduled-banner"]').should("not.exist");
      cy.get('[data-testid="account-deletion-password-input"]').should("exist");
      pendingRequestId().should("eq", null);

      cy.reload();
      cy.wait_for_page_hydration();
      cy.get('[data-testid="account-deletion-card"]').should("be.visible");
      cy.get('[data-testid="account-deletion-pending-panel"]').should("not.exist");
      cy.get('[data-testid="account-deletion-scheduled-banner"]').should("not.exist");
    });
  });

  it("keeps the account from the e-mailed link only once its button is pressed", () => {
    registerAndStaySignedIn().then((user) => {
      scheduleDeletionViaRequest(user.password);
      mintCancelToken(user.email).then((token: string) => {
        cy.logout_via_request();
        cy.clearAllCookies();
        // The cancel endpoint's per-IP budget is shared with the rest of the run.
        cy.reset_rate_limit();

        cy.intercept({ method: "POST", url: "**/api/auth/account-deletion/cancel" }).as("cancelWithToken");
        cy.visit(`/auth/cancel-account-deletion?token=${encodeURIComponent(token)}`);
        cy.wait_for_page_hydration();
        cy.title().should("match", /^Keep your account \| .+$/);
        cy.get('[data-testid="confirm-cancel-account-deletion-button"]').should("be.visible");
        cy.get('[data-testid="account-deletion-cancelled-message"]').should("not.exist");

        // Opening the link changed nothing.
        cy.get("@cancelWithToken.all").should("have.length", 0);
        cy.login_via_request(user.email, user.password).then((ok: boolean) => {
          expect(ok, "login").to.be.true;
        });
        pendingRequestId().should("be.a", "string");
        cy.logout_via_request();
        cy.clearAllCookies();

        cy.visit(`/auth/cancel-account-deletion?token=${encodeURIComponent(token)}`);
        cy.wait_for_page_hydration();
        cy.get('[data-testid="confirm-cancel-account-deletion-button"]').should("not.be.disabled").click();
        cy.wait("@cancelWithToken").its("response.statusCode").should("eq", 200);
        cy.get('[data-testid="account-deletion-cancelled-message"]').should("be.visible");
        cy.get('[data-testid="account-deletion-cancel-error"]').should("not.exist");

        cy.login_via_request(user.email, user.password).then((ok: boolean) => {
          expect(ok, "login").to.be.true;
        });
        pendingRequestId().should("eq", null);
        cy.logout_via_request();
      });
    });
  });

  it("tells an administrator that they cannot delete their own account", () => {
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
    });
    cy.visit("/account/deletion");
    cy.wait_for_page_hydration();
    cy.get('[data-testid="account-deletion-card"]').should("be.visible");
    cy.get('[data-testid="account-deletion-blockers"]')
      .scrollIntoView()
      .should("be.visible")
      .and("contain.text", "Administrators cannot delete their own account");
    // Nothing an administrator can do here resolves it: no form at all.
    cy.get('[data-testid="account-deletion-password-input"]').should("not.exist");
    cy.get('[data-testid="schedule-account-deletion-button"]').should("not.exist");
    cy.get('[data-testid="account-deletion-pending-panel"]').should("not.exist");
    cy.logout_via_request();
  });

  it("shows an error for an invalid link", () => {
    cy.clearAllCookies();
    cy.reset_rate_limit();
    cy.intercept({ method: "POST", url: "**/api/auth/account-deletion/cancel", times: 1 }).as("cancelWithToken");
    cy.visit("/auth/cancel-account-deletion?token=not-a-real-account-deletion-cancel-token");
    cy.wait_for_page_hydration();
    cy.get('[data-testid="confirm-cancel-account-deletion-button"]').should("not.be.disabled").click();
    cy.wait("@cancelWithToken").its("response.statusCode").should("eq", 404);
    cy.get('[data-testid="account-deletion-cancel-error"]').should("be.visible");
    cy.get('[data-testid="account-deletion-cancelled-message"]').should("not.exist");
  });
});
