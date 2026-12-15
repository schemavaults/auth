// Self-service account deletion: DELETE /api/me, and the "Delete account"
// card on /account. The signed-in user re-authenticates (current password,
// the account's e-mail address typed as confirmation, and a second factor
// when MFA is on). The account is hard deleted, like the admin
// DELETE /api/admin/users/{uid}: organizations where the user is the only
// member go with it, and the session cookies are cleared. Deletion is
// refused (409) while the user is the only owner of an organization that
// has other members.
//
// The login lockout that wrong passwords here count against is pinned by
// rate_limiting/AccountDeletionPasswordLockout.cy.ts.
//
// The "last platform administrator" refusal is covered by unit tests
// (auth-server/src/lib/account-deletion/policy.test.ts): exercising it here
// would need a deployment whose only administrator is the superuser, and
// other specs promote users to administrator.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

interface WhoamiResponseBody {
  success: boolean;
  user?: { uid: string; email: string };
}

interface DeleteMyAccountResponseBody {
  success: boolean;
  error?: string;
  message?: string;
  data?: { deleted_uid: string; deleted_organization_ids: string[] };
  organizations?: { organization_id: string; name: string }[];
}

interface MembersResponseBody {
  success: boolean;
  data?: { members: { uid: string; role: string }[] };
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

interface TestUser {
  uid: string;
  email: string;
  password: string;
}

/** Registers a fresh regular user and leaves them signed in. */
function createSignedInUser(): Cypress.Chainable<TestUser> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy
      .create_and_login_as_regular_user_via_request(credentials)
      .then((created: boolean) => {
        expect(created, "regular user registration").to.be.true;
        return cy.request<WhoamiResponseBody>({
          method: "GET",
          url: `/api/auth/whoami/${AUTH_APP_ID}`,
        });
      })
      .then((whoami) => {
        expect(whoami.status).to.eq(200);
        const uid = whoami.body.user?.uid;
        if (!uid) throw new Error("whoami did not return the new user's uid");
        return { uid, ...credentials };
      }),
  );
}

function randomOrganizationId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function deleteMyAccount(
  body: Record<string, unknown>,
): Cypress.Chainable<Cypress.Response<DeleteMyAccountResponseBody>> {
  return cy.request<DeleteMyAccountResponseBody>({
    method: "DELETE",
    url: "/api/me",
    body,
    failOnStatusCode: false,
  });
}

function expectSignedOut(): void {
  cy.request({
    method: "GET",
    url: `/api/auth/whoami/${AUTH_APP_ID}`,
    failOnStatusCode: false,
  })
    .its("status")
    .should("eq", 401);
}

function expectAccountGone(user: TestUser): void {
  cy.reset_rate_limit();
  cy.login_via_request(user.email, user.password).then((ok: boolean) => {
    expect(ok, "login to the deleted account").to.be.false;
  });
}

/** Signs in as the superuser; call it signed out. */
function loginAsSuperuser(): void {
  cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
    if (!ok) throw new Error("Failed to login as superuser");
  });
}

describe("Self-service account deletion (DELETE /api/me)", () => {
  beforeEach(() => {
    cy.reset_rate_limit();
  });

  it("refuses a wrong e-mail confirmation and a wrong password, and keeps the account", () => {
    createSignedInUser().then((user) => {
      deleteMyAccount({ email_confirmation: `other-${user.email}`, password: user.password }).then((response) => {
        expect(response.status).to.eq(400);
        expect(response.body.success).to.eq(false);
        expect(response.body.error).to.eq("email_confirmation_mismatch");
      });
      deleteMyAccount({ email_confirmation: user.email, password: `${user.password}-wrong` }).then((response) => {
        expect(response.status).to.eq(401);
        expect(response.body.success).to.eq(false);
        expect(response.body.error).to.eq("invalid_password");
      });
      // A JSON body only: a form or text body is refused before anything is checked.
      cy.request({
        method: "DELETE",
        url: "/api/me",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ email_confirmation: user.email, password: user.password }),
        failOnStatusCode: false,
      })
        .its("status")
        .should("eq", 415);
      // A page on another origin cannot make the browser's cookie delete it.
      cy.request<DeleteMyAccountResponseBody>({
        method: "DELETE",
        url: "/api/me",
        headers: { Origin: "https://attacker.example" },
        body: { email_confirmation: user.email, password: user.password },
        failOnStatusCode: false,
      }).then((response) => {
        expect(response.status).to.eq(403);
        expect(response.body.error).to.eq("cross_site_request");
      });

      // Still there, still signed in.
      cy.request<WhoamiResponseBody>({ method: "GET", url: `/api/auth/whoami/${AUTH_APP_ID}` })
        .its("body.user.uid")
        .should("eq", user.uid);
    });
  });

  it("deletes the account, its sole-member organizations, and signs the browser out", () => {
    createSignedInUser().then((user) => {
      const organization_id = randomOrganizationId("self-delete-solo");
      cy.create_organization_via_request({ organization_id, name: `Solo ${organization_id}` });

      // The typed confirmation is case-insensitive and ignores surrounding spaces.
      deleteMyAccount({ email_confirmation: `  ${user.email.toUpperCase()} `, password: user.password }).then(
        (response) => {
          expect(response.status).to.eq(200);
          expect(response.body.success).to.eq(true);
          expect(response.body.data?.deleted_uid).to.eq(user.uid);
          expect(response.body.data?.deleted_organization_ids).to.deep.eq([organization_id]);
        },
      );

      expectSignedOut();
      expectAccountGone(user);

      loginAsSuperuser();
      cy.request<MembersResponseBody>({ method: "GET", url: `/api/organizations/${organization_id}/members` })
        .its("body.data.members")
        .should("have.length", 0);
      cy.logout_via_request();
    });
  });

  it("refuses the only owner of an organization with other members until someone else owns it", () => {
    createSignedInUser().then((other) => {
      cy.logout_via_request();
      createSignedInUser().then((owner) => {
        const organization_id = randomOrganizationId("self-delete-shared");
        const name = `Shared ${organization_id}`;
        cy.create_organization_via_request({ organization_id, name });
        cy.logout_via_request();

        // A platform administrator adds the other user as a plain member.
        loginAsSuperuser();
        cy.request({
          method: "POST",
          url: `/api/organizations/${organization_id}/members`,
          body: { input_mode: "uid", identifier: other.uid, role: "member" },
        })
          .its("status")
          .should("be.oneOf", [200, 201]);
        cy.logout_via_request();

        cy.reset_rate_limit();
        cy.login_via_request(owner.email, owner.password).then((ok: boolean) => {
          expect(ok, "owner login").to.be.true;
        });
        deleteMyAccount({ email_confirmation: owner.email, password: owner.password }).then((response) => {
          expect(response.status).to.eq(409);
          expect(response.body.success).to.eq(false);
          expect(response.body.error).to.eq("sole_owner_of_shared_organizations");
          expect(response.body.organizations).to.deep.eq([{ organization_id, name }]);
        });
        // Refused: nothing was deleted, the session still works.
        cy.request<WhoamiResponseBody>({ method: "GET", url: `/api/auth/whoami/${AUTH_APP_ID}` })
          .its("body.user.uid")
          .should("eq", owner.uid);

        // The account page shows why, and does not offer the deletion.
        cy.visit("/account");
        cy.wait_for_page_hydration();
        cy.get('[data-testid="delete-account-card"]').scrollIntoView().should("be.visible");
        cy.get('[data-testid="delete-account-organizations-blocking"]')
          .should("be.visible")
          .find(`[data-organization-id="${organization_id}"]`)
          .should("exist");
        cy.get('[data-testid="open-delete-account-dialog-button"]').should("be.disabled");

        // Once the other member is an owner too, the account can go; the
        // organization stays with its remaining member.
        cy.request({
          method: "PATCH",
          url: `/api/organizations/${organization_id}/members/${other.uid}/role`,
          body: { role: "owner" },
        })
          .its("status")
          .should("eq", 200);
        deleteMyAccount({ email_confirmation: owner.email, password: owner.password }).then((response) => {
          expect(response.status).to.eq(200);
          expect(response.body.data?.deleted_organization_ids).to.deep.eq([]);
        });
        expectSignedOut();
        expectAccountGone(owner);

        loginAsSuperuser();
        cy.request<MembersResponseBody>({ method: "GET", url: `/api/organizations/${organization_id}/members` })
          .its("body.data.members")
          .should((members) => {
            expect(members.map((member: { uid: string; role: string }) => [member.uid, member.role])).to.deep.eq([
              [other.uid, "owner"],
            ]);
          });
        cy.request({ method: "DELETE", url: `/api/organizations/${organization_id}` })
          .its("status")
          .should("eq", 200);
        cy.logout_via_request();
      });
    });
  });

  it("requires the second factor of an account with MFA", () => {
    createSignedInUser().then((user) => {
      cy.enroll_test_user_mfa({ email: user.email }).then((mfa) => {
        deleteMyAccount({ email_confirmation: user.email, password: user.password }).then((response) => {
          expect(response.status).to.eq(400);
          expect(response.body.error).to.eq("mfa_proof_required");
        });
        deleteMyAccount({
          email_confirmation: user.email,
          password: user.password,
          mfa_proof: { type: "totp", factor_id: mfa.factor_id, code: "000000" },
        }).then((response) => {
          expect(response.status).to.eq(401);
          expect(response.body.error).to.eq("invalid_mfa_proof");
        });
        const recovery_code = mfa.recovery_codes[0];
        if (!recovery_code) throw new Error("enroll_test_user_mfa returned no recovery codes");
        deleteMyAccount({
          email_confirmation: user.email,
          password: user.password,
          mfa_proof: { type: "recovery_code", recovery_code },
        }).then((response) => {
          expect(response.status).to.eq(200);
          expect(response.body.data?.deleted_uid).to.eq(user.uid);
        });
        expectSignedOut();
      });
    });
  });
});

describe("Delete account card (/account)", () => {
  beforeEach(() => {
    cy.reset_rate_limit();
  });

  it("lists the organizations deleted with the account, deletes it and signs out", () => {
    createSignedInUser().then((user) => {
      const organization_id = randomOrganizationId("self-delete-ui");
      cy.create_organization_via_request({ organization_id, name: `UI ${organization_id}` });

      cy.visit("/account");
      cy.wait_for_page_hydration();
      cy.get('[data-testid="delete-account-card"]').scrollIntoView().should("be.visible");
      cy.get('[data-testid="delete-account-organizations-deleted"]')
        .find(`[data-organization-id="${organization_id}"]`)
        .should("exist");

      cy.open_dialog_with_button("open-delete-account-dialog-button", "delete-account-dialog-content");
      cy.get('[data-testid="delete-account-confirm-button"]').should("be.disabled");
      cy.get('[data-testid="delete-account-email-input"]').type(user.email);
      cy.get('[data-testid="delete-account-password-input"]').type(`${user.password}-wrong`, { log: false });
      cy.get('[data-testid="delete-account-confirm-button"]').should("not.be.disabled").click();
      cy.get('[data-testid="delete-account-error"]').should("contain.text", "Incorrect password");
      cy.get('[data-testid="delete-account-password-input"]').should("have.value", "");

      cy.intercept({ method: "DELETE", url: "**/api/me", times: 1 }).as("deleteMyAccount");
      cy.get('[data-testid="delete-account-password-input"]').type(user.password, { log: false });
      cy.get('[data-testid="delete-account-confirm-button"]').click();
      cy.wait("@deleteMyAccount").its("response.statusCode").should("eq", 200);

      cy.location("pathname", { timeout: 20000 }).should("not.eq", "/account");
      expectSignedOut();
      expectAccountGone(user);
    });
  });
});
