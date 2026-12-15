// Pins the browser tab titles of the auth server's pages
// (auth-server/src/lib/page-metadata/): "<page title> | <friendly name>",
// fixed per route. A page's generateMetadata runs outside its route guard
// (and, for link unfurlers, before the response starts), so the titles of
// pages showing an organization, a user, an app or an error must never carry
// those records' details:
//   - the public sign-in pages carry their own titles,
//   - an organization page's and an admin user page's titles do not name the
//     organization / the user, even to someone allowed to see the page,
//   - a signed-out request for an organization page, made as an HTML-limited
//     bot (which gets the metadata before the page renders), returns nothing
//     about the organization.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

/** A user agent Next.js treats as an HTML-limited bot (metadata is blocking). */
const LINK_UNFURLER_USER_AGENT = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

function loginAsSuperuser(): void {
  cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
    if (!ok) throw new Error("Failed to login as superuser");
  });
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Creates an organization (as the superuser) with a name no title should carry. */
function createSecretlyNamedOrganization(): Cypress.Chainable<{ organization_id: string; name: string }> {
  const suffix: string = randomSuffix();
  const organization = {
    organization_id: `e2e-page-titles-${suffix}`,
    name: `Confidential Org ${suffix}`,
  };
  loginAsSuperuser();
  return cy
    .create_organization_via_request(organization)
    .then(() => cy.wrap(organization, { log: false }));
}

describe("Page titles", () => {
  it("titles the public sign-in pages", () => {
    cy.visit("/auth/login");
    cy.title().should("match", /^Sign in \| .+$/);
    cy.visit("/auth/register");
    cy.title().should("match", /^Register \| .+$/);
    cy.visit("/help");
    cy.title().should("match", /^Help & FAQ \| .+$/);
    // The e-mailed link's page; opening it changes nothing (no auto-submit).
    cy.visit("/auth/cancel-account-deletion?token=page-title-probe");
    cy.title().should("match", /^Keep your account \| .+$/);
  });

  it("does not name the organization in an organization page's title", () => {
    createSecretlyNamedOrganization().then(({ organization_id, name }) => {
      cy.visit(`/orgs/${organization_id}`);
      cy.wait_for_page_hydration();
      // The page itself, behind its route guard, does show the name.
      cy.contains(name).should("be.visible");
      cy.title().should("match", /^Organization \| .+$/);
      cy.title().should("not.include", name);
      cy.title().should("not.include", organization_id);
    });
  });

  it("does not name the user in an admin user page's title", () => {
    cy.generate_random_test_user_credentials().then((credentials) => {
      cy.create_and_login_as_regular_user_via_request(credentials).then((ok: boolean) => {
        expect(ok, "registration").to.be.true;
      });
      cy.request<{ user: { uid: string } }>(`/api/auth/whoami/${AUTH_APP_ID}`).then((response) => {
        const uid: string = response.body.user.uid;
        cy.logout_via_request();
        loginAsSuperuser();
        cy.visit(`/admin/users/${uid}`);
        cy.wait_for_page_hydration();
        cy.contains(credentials.email).should("be.visible");
        cy.title().should("match", /^User · Admin \| .+$/);
        cy.title().should("not.include", credentials.email);
        cy.title().should("not.include", uid);
      });
    });
  });

  it("tells a signed-out link unfurler nothing about an organization", () => {
    createSecretlyNamedOrganization().then(({ organization_id, name }) => {
      cy.logout_via_request();
      cy.clearAllCookies();
      cy.request({
        url: `/orgs/${organization_id}`,
        headers: { "User-Agent": LINK_UNFURLER_USER_AGENT },
        followRedirect: false,
        failOnStatusCode: false,
      }).then((response) => {
        const body: string = typeof response.body === "string" ? response.body : JSON.stringify(response.body ?? "");
        expect(body, "response body").not.to.include(name);
      });
    });
  });
});
