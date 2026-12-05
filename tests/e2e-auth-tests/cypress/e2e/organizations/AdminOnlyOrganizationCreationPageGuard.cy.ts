// The `/orgs/new` page's own `admin_only_organization_creation` guard.
//
// The page resolves the `admin_only_organization_creation` server setting in
// its own server component (`orgs/new/page.tsx`) and sends a non-admin to
// `/error?error=403&error_id=forbidden`. That is a separate code path from the
// API check `organizations/OrganizationApiValidation.cy.ts` already pins
// (`POST /api/organizations` -> 403) and from the UI that hides the
// "Create organization" button, so a regression in the page guard would leave
// the form reachable to every signed-in user while no other spec noticed.
//
// Scope: only this page's response to the setting. Organization creation
// itself, the button on `/orgs`, and the API are covered elsewhere.

const SETTING = "admin_only_organization_creation" as const;
const PAGE = "/orgs/new" as const;

interface Credentials {
  email: string;
  password: string;
}

// Module marker: keeps this spec's top-level interfaces file-scoped.
export {};

function signOutIfSignedIn(): void {
  cy.is_authenticated().then((authenticated: boolean) => {
    if (authenticated) {
      cy.logout_via_request();
    }
  });
}

/**
 * Sets the deployment-wide setting as the superuser. Leaves the browser
 * signed in as the superuser.
 */
function setAdminOnlyOrganizationCreation(value: boolean): void {
  signOutIfSignedIn();
  cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
    expect(ok, "login as superuser").to.be.true;
    cy.request({
      method: "PATCH",
      url: `/api/admin/settings/${SETTING}`,
      body: { value },
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status, `PATCH ${SETTING} = ${value}`).to.eq(200);
    });
  });
}

function signInAs(user: Credentials): void {
  signOutIfSignedIn();
  cy.login_via_request(user.email, user.password).then((ok: boolean) =>
    expect(ok, `login as ${user.email}`).to.be.true,
  );
}

function expectCreateOrganizationPageRendered(): void {
  cy.url().should("include", PAGE);
  cy.contains("Create a new organization").should("exist");
  cy.get("button#submit-create-organization-form-button").should("exist");
}

describe("Create organization page admin-only guard", () => {
  let user: Credentials;

  before(() => {
    cy.generate_random_test_user_credentials().then(
      (credentials: Credentials) => {
        cy.create_and_login_as_regular_user_via_request(credentials).then(
          (ok: boolean) => {
            expect(ok, "register a non-admin user").to.be.true;
            user = credentials;
          },
        );
      },
    );
  });

  after(() => {
    // Restore the default so the rest of the suite can create organizations.
    setAdminOnlyOrganizationCreation(false);
  });

  it("serves /orgs/new to a non-admin while admin_only_organization_creation is off", () => {
    setAdminOnlyOrganizationCreation(false);
    signInAs(user);

    cy.visit(PAGE, { failOnStatusCode: false });

    expectCreateOrganizationPageRendered();
  });

  it("redirects a non-admin off /orgs/new to the 403 error page while admin_only_organization_creation is on", () => {
    setAdminOnlyOrganizationCreation(true);
    signInAs(user);

    cy.visit(PAGE, { failOnStatusCode: false });

    cy.url().should("not.include", PAGE);
    cy.url().should("include", "/error");
    cy.url().should("include", "error=403");
    cy.url().should("include", "error_id=forbidden");
  });

  it("still serves /orgs/new to a platform administrator while admin_only_organization_creation is on", () => {
    // Leaves the browser signed in as the superuser, who is a platform admin.
    setAdminOnlyOrganizationCreation(true);

    cy.visit(PAGE, { failOnStatusCode: false });

    expectCreateOrganizationPageRendered();
  });
});
