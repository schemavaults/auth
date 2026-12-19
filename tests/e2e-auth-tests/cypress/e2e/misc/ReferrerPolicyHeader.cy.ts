// Pins the auth server's referrer policy: every response carries
// `Referrer-Policy: no-referrer`, so no page sends its URL (and a secret in
// its query string, like the e-mailed account deletion cancellation token of
// /auth/cancel-account-deletion?token=...) in a `Referer` header, whatever
// the browser's default policy. The header comes from the `headers()` rules
// of auth-server/next.config.ts, built by
// auth-server/src/lib/security-headers/referrer-policy.ts, next to the
// clickjacking protection headers (ClickjackingProtectionHeaders.cy.ts).
//
// cy.request() reads the server's raw response headers.

const NO_REFERRER = "no-referrer";

function expectNoReferrer(response: Cypress.Response<unknown>, url: string): void {
  // Duplicate headers would be joined into one comma-separated value, so an
  // exact match also proves a single policy was sent.
  expect(response.headers["referrer-policy"], `${url} Referrer-Policy`).to.eq(NO_REFERRER);
}

function requestAndExpectNoReferrer(url: string, expectedStatus: number): void {
  cy.request({
    method: "GET",
    url,
    followRedirect: false,
    failOnStatusCode: false,
  }).then((response) => {
    expect(response.status, `${url} status`).to.eq(expectedStatus);
    expectNoReferrer(response, url);
  });
}

describe("Referrer-Policy header", () => {
  beforeEach(() => {
    cy.clearCookies();
  });

  it("sends no Referer from the pages that carry a secret or flow parameters in their URL", () => {
    requestAndExpectNoReferrer("/auth/cancel-account-deletion?token=not-a-real-token", 200);
    requestAndExpectNoReferrer("/auth/cancel-account-deletion", 200);
    requestAndExpectNoReferrer("/auth/login", 200);
    requestAndExpectNoReferrer("/auth/register", 200);
  });

  it("sends no Referer from the public pages, the API, the docs and the 404 page", () => {
    requestAndExpectNoReferrer("/", 200);
    requestAndExpectNoReferrer("/docs", 200);
    requestAndExpectNoReferrer("/api/openapi.json", 200);
    requestAndExpectNoReferrer("/api/me/account-deletion", 401);
    requestAndExpectNoReferrer("/.well-known/openid-configuration", 200);
    requestAndExpectNoReferrer("/this-page-does-not-exist", 404);
  });

  it("sends no Referer from the redirect that sends a signed-out visitor to sign in", () => {
    cy.request({
      method: "GET",
      url: "/account/deletion",
      followRedirect: false,
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status).to.be.within(300, 399);
      expectNoReferrer(response, "/account/deletion");
    });
  });

  it("sends no Referer from signed-in pages", () => {
    cy.create_and_login_as_superuser_via_request().then((loggedIn: boolean) => {
      expect(loggedIn, "superuser login should succeed").to.be.true;
      requestAndExpectNoReferrer("/account/deletion", 200);
      requestAndExpectNoReferrer("/account/connected-apps", 200);
      requestAndExpectNoReferrer("/admin", 200);
    });
  });

  it("applies to the branding assets, whose route handler sends its own CSP", () => {
    for (const url of ["/branding/favicon", "/favicon.ico"]) {
      cy.request({ method: "GET", url }).then((response) => {
        expect(response.status, `${url} status`).to.eq(200);
        expect(String(response.headers["content-security-policy"]), `${url} CSP`).to.include("sandbox");
        expectNoReferrer(response, url);
      });
    }
  });
});
