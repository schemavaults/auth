// A password reset ends every other reset link sent to the account: someone
// who also holds an older link (a forwarded or leaked e-mail) must not be
// able to set the password again after the user reset it.

interface PasswordResetConfirmResponseBody {
  success: boolean;
  message: string;
}

function requestResetLink(email: string): Cypress.Chainable<string> {
  return cy
    .request({
      method: "GET",
      url: `/api/test/password-reset-token/${encodeURIComponent(email)}`,
    })
    .then((response) => {
      expect(response.status).to.equal(200);
      expect(response.body.token).to.be.a("string");
      return response.body.token as string;
    });
}

function confirmReset(token: string, new_password: string) {
  return cy.request<PasswordResetConfirmResponseBody>({
    method: "POST",
    url: "/api/auth/reset-password/confirm",
    body: { token, new_password },
    failOnStatusCode: false,
  });
}

describe("Password Reset Ends Other Reset Links", () => {
  it("refuses a second reset link once the first one was used", () => {
    const firstNewPassword = "FirstLinkPass123!@#";
    const secondNewPassword = "SecondLinkPass456!@#";

    cy.generate_random_test_user_credentials().then((credentials) => {
      cy.create_and_login_as_regular_user_via_request(credentials).then((success) => {
        expect(success, "create_and_login_as_regular_user_via_request should succeed").to.be.true;
        cy.logout_via_request();

        // Two links are outstanding at once, as when the user asks twice.
        requestResetLink(credentials.email).then((firstLink) => {
          requestResetLink(credentials.email).then((secondLink) => {
            expect(secondLink).to.not.equal(firstLink);

            confirmReset(firstLink, firstNewPassword).then((response) => {
              expect(response.status, "the first link resets the password").to.equal(200);
              expect(response.body.success).to.be.true;
            });

            confirmReset(secondLink, secondNewPassword).then((response) => {
              expect(response.status, "the second link is dead after the first was used").to.equal(400);
              expect(response.body.success).to.be.false;
              expect(response.body.message).to.equal("Invalid or expired reset token");
            });

            // The password is the one the first link set.
            cy.login_via_request(credentials.email, secondNewPassword).then((loggedIn) => {
              expect(loggedIn, "the second link's password must not have been set").to.be.false;
            });
            cy.login_via_request(credentials.email, firstNewPassword).then((loggedIn) => {
              expect(loggedIn, "the first link's password signs in").to.be.true;
            });
          });
        });
      });
    });
  });

  it("refuses a link requested before the password was reset through a newer one", () => {
    const newPassword = "NewestLinkPass789!@#";

    cy.generate_random_test_user_credentials().then((credentials) => {
      cy.create_and_login_as_regular_user_via_request(credentials).then((success) => {
        expect(success, "create_and_login_as_regular_user_via_request should succeed").to.be.true;
        cy.logout_via_request();

        requestResetLink(credentials.email).then((olderLink) => {
          requestResetLink(credentials.email).then((newerLink) => {
            confirmReset(newerLink, newPassword).then((response) => {
              expect(response.status).to.equal(200);
            });

            confirmReset(olderLink, "OlderLinkPass000!@#").then((response) => {
              expect(response.status, "an older link is dead once a newer one was used").to.equal(400);
              expect(response.body.message).to.equal("Invalid or expired reset token");
            });

            cy.login_via_request(credentials.email, newPassword).then((loggedIn) => {
              expect(loggedIn, "the newer link's password signs in").to.be.true;
            });
          });
        });
      });
    });
  });
});
