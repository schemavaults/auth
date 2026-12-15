// DELETE /api/me (self-service account deletion) checks the current
// password. A wrong one counts against the same failure-counted login
// lockouts as POST /api/auth/login (10 per 30 minutes per IP + address, 30
// per hour per address), so the endpoint gives a stolen session no extra
// guesses at the password. Once spent, the right password is refused too.
//
// cy.reset_rate_limit() clears these counters, so nothing between the
// failures and the assertions may call a helper that resets them.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();
const LOGIN_LOCKOUT_BUDGET = 10;

interface WhoamiResponseBody {
  user?: { uid: string };
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

describe("Account deletion password lockout", () => {
  it("counts wrong passwords against the login lockout and then refuses the right one", () => {
    cy.generate_random_test_user_credentials().then((credentials) => {
      cy.create_and_login_as_regular_user_via_request(credentials).then((ok: boolean) => {
        expect(ok, "regular user registration").to.be.true;
      });
      cy.request<WhoamiResponseBody>({ method: "GET", url: `/api/auth/whoami/${AUTH_APP_ID}` }).then((whoami) => {
        const uid = whoami.body.user?.uid;
        expect(uid, "uid").to.be.a("string");

        for (let attempt = 1; attempt <= LOGIN_LOCKOUT_BUDGET; attempt++) {
          cy.request({
            method: "DELETE",
            url: "/api/me",
            body: { email_confirmation: credentials.email, password: `${credentials.password}-wrong` },
            failOnStatusCode: false,
          })
            .its("status")
            .should("eq", 401);
        }
        cy.request({
          method: "DELETE",
          url: "/api/me",
          body: { email_confirmation: credentials.email, password: credentials.password },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status, "right password once the budget is spent").to.eq(429);
          expect(response.headers).to.have.property("retry-after");
        });

        // Nothing was deleted.
        cy.request<WhoamiResponseBody>({ method: "GET", url: `/api/auth/whoami/${AUTH_APP_ID}` })
          .its("body.user.uid")
          .should("eq", uid);
        cy.reset_rate_limit();
      });
    });
  });
});
