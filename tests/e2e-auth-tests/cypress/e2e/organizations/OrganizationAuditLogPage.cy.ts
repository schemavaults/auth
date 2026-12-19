// The organization audit log page (/orgs/{organization_id}/audit-log).
//
// `organizations/AuditLogApi.cy.ts` pins who may read
// `GET /api/organizations/{organization_id}/audit-log`. The page in front of
// it carries that rule a second time, in its own route guard
// (`orgs/[organization_id]/audit-log/page.tsx`) and in the `canViewAuditLog`
// prop that shows the link on the organization page, and nothing pinned
// either. This spec covers only that page:
//   - an owner reaches it from the organization page and sees the
//     organization's recorded events,
//   - a plain member is not offered the link,
//   - a plain member who visits the URL anyway gets the 403 error page
//     (the page guard, not the endpoint's),
//   - a platform administrator reads it without being a member at all.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

interface User {
  email: string;
  password: string;
  uid: string;
}

/** The signed-in user's uid. */
function currentUid(): Cypress.Chainable<string> {
  return cy
    .request<{ user: { uid: string } }>(`/api/auth/whoami/${AUTH_APP_ID}`)
    .then((response) => response.body.user.uid);
}

/**
 * A fresh, e-mail-verified regular user (joining an organization needs a
 * verified address), left signed in.
 */
function registerUser(): Cypress.Chainable<User> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy
      .create_and_login_as_regular_user_via_request(credentials)
      .then((ok: boolean) => {
        expect(ok, "registration").to.be.true;
        cy.verify_email_via_request(credentials.email).then((verified: boolean) => {
          expect(verified, "email verified").to.be.true;
        });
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

interface OrganizationWithMember {
  organization_id: string;
  owner: User;
  member: User;
}

/**
 * An organization whose owner is a regular user, with one further regular
 * user holding the plain `member` role (invited by user id and accepted, so
 * the log holds an invitation and an acceptance too). Nobody is left signed
 * in.
 */
function organizationWithMember(): Cypress.Chainable<OrganizationWithMember> {
  const organization_id = `e2e-auditpage-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
  return registerUser().then((member) => {
    cy.logout_via_request();
    return registerUser().then((owner) => {
      cy.create_organization_via_request({
        organization_id,
        name: `Audit page ${organization_id}`,
      }).then((created: boolean) => expect(created, "organization created").to.be.true);

      cy.request<{ data: { invitation: { invitation_id: string } } }>({
        method: "POST",
        url: `/api/organizations/${organization_id}/invitations`,
        body: { input_mode: "uid", identifier: member.uid },
      }).then((invited) => {
        expect(invited.status).to.eq(201);
        const invitation_id: string = invited.body.data.invitation.invitation_id;

        cy.logout_via_request();
        loginAs(member);
        cy.request({
          method: "PATCH",
          url: `/api/organizations/${organization_id}/invitations/${invitation_id}`,
          body: { action: "accept" },
        }).then((accepted) => expect(accepted.status).to.eq(200));
        cy.logout_via_request();
      });

      return cy.wrap<OrganizationWithMember>(
        { organization_id, owner, member },
        { log: false },
      );
    });
  });
}

describe("Organization audit log page", () => {
  it("lets an owner open the organization's audit log from the organization page", () => {
    organizationWithMember().then(({ organization_id, owner, member }) => {
      loginAs(owner);
      cy.visit(`/orgs/${organization_id}`);
      cy.wait_for_page_hydration();

      cy.get('[data-testid="view-organization-audit-log-link"]').click();
      cy.location("pathname").should("eq", `/orgs/${organization_id}/audit-log`);

      cy.get('[data-testid="audit-log-card"]', { timeout: 20000 }).should("be.visible");
      cy.get('[data-testid="audit-log-card"]').should(
        "contain.text",
        `Audit log of Audit page ${organization_id}`,
      );

      // The organization's creation, the invitation and its acceptance.
      cy.get('[data-testid="audit-log-entry"]').should("have.length.at.least", 3);
      cy.get(
        '[data-testid="audit-log-entry"][data-event-type="organization.invitation_sent"]',
      ).should("have.length", 1);
      cy.get(
        '[data-testid="audit-log-entry"][data-event-type="organization.invitation_accepted"]',
      )
        .should("have.length", 1)
        .find('[data-testid="audit-log-entry-description"]')
        .should("contain.text", member.email);
      // The page passes the viewer's own uid down, so the owner's own
      // actions are described in the second person.
      cy.get(
        '[data-testid="audit-log-entry"][data-event-type="organization.created"]',
      )
        .should("have.length", 1)
        .find('[data-testid="audit-log-entry-description"]')
        .should("contain.text", "You created the organization.");

      // An organization's log never carries the address or the User-Agent
      // of the request behind an event; those are the requester's own.
      cy.get('[data-testid="audit-log-entry-request"]').should("not.exist");

      cy.get('[data-testid="organization-audit-log-back-link"]').click();
      cy.location("pathname").should("eq", `/orgs/${organization_id}`);
    });
  });

  it("does not offer the audit log link to a member who is not an owner", () => {
    organizationWithMember().then(({ organization_id, member }) => {
      loginAs(member);
      cy.visit(`/orgs/${organization_id}`);
      cy.wait_for_page_hydration();

      // The member does reach the organization page itself.
      cy.location("pathname").should("eq", `/orgs/${organization_id}`);
      cy.contains(`Audit page ${organization_id}`).should("exist");

      cy.get('[data-testid="view-organization-audit-log-link"]').should("not.exist");
    });
  });

  it("sends a member who is not an owner to the 403 error page", () => {
    organizationWithMember().then(({ organization_id, member }) => {
      loginAs(member);
      cy.visit(`/orgs/${organization_id}/audit-log`, { failOnStatusCode: false });

      cy.url().should("include", "/error");
      cy.url().should("include", "error=403");
      cy.url().should("include", "error_id=forbidden");
      cy.get('[data-testid="audit-log-card"]').should("not.exist");
    });
  });

  it("shows a platform administrator the audit log of an organization they do not belong to", () => {
    organizationWithMember().then(({ organization_id }) => {
      cy.create_and_login_as_superuser_via_request().then((ok: boolean) =>
        expect(ok, "signed in as the superuser").to.be.true,
      );

      cy.visit(`/orgs/${organization_id}/audit-log`);
      cy.get('[data-testid="audit-log-card"]', { timeout: 20000 }).should("be.visible");
      cy.get(
        '[data-testid="audit-log-entry"][data-event-type="organization.created"]',
      ).should("have.length", 1);
    });
  });
});
