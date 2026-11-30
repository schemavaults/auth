// Pins the login CSRF protection of the endpoints that sign a browser in from
// credentials in the request body (auth-server/src/lib/csrf/):
//   POST /api/auth/login, POST /api/auth/register, POST /api/auth/mfa/verify
// A page on another site must not be able to sign a visitor's browser in to
// the attacker's account (whatever the victim enrolls or approves afterwards,
// a passkey or a third-party consent, would land in it):
//   - bodies an HTML form can send (text/plain, urlencoded, multipart) and
//     unlabelled bodies are refused with 415 before they are read;
//   - browser requests whose `Origin` or `Sec-Fetch-Site` name another origin
//     (another site, a sibling subdomain, the opaque `null` origin) are
//     refused with 403.
// Neither refusal sets a cookie, creates an account or spends a rate-limit
// budget, while the auth server's own same-origin requests and non-browser
// callers (which send neither header, like every other spec's cy.request())
// keep working.

import {
  type CodeChallengeWithDetails,
  DEFAULT_AUTH_SCOPE,
  PKCE_ProofKeyManager,
  RefreshTokenCookieName,
} from "@schemavaults/auth-common";
import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();
const FOREIGN_ORIGIN = "https://attacker.example";
const UNKNOWN_CHALLENGE_ID = "00000000-0000-4000-8000-000000000000";

interface AuthResponseBody {
  kind?: string;
  success?: boolean;
  message?: string;
  authorization_code?: string;
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

function ownOrigin(): string {
  return new URL(Cypress.config("baseUrl")!).origin;
}

/** A sibling subdomain of the auth server's host (same site, other origin). */
function siblingOrigin(): string {
  const url = new URL(ownOrigin());
  url.hostname = `evil.${url.hostname}`;
  return url.origin;
}

/** A complete, valid login / register body for the auth server's own app. */
function authBody(email: string, password: string): Cypress.Chainable<Record<string, unknown>> {
  const verifier = PKCE_ProofKeyManager.createCodeVerifier(Date.now());
  return cy
    .wrap<Promise<CodeChallengeWithDetails>, CodeChallengeWithDetails>(
      PKCE_ProofKeyManager.createCodeChallenge(verifier),
      { log: false },
    )
    .then((challenge): Record<string, unknown> => ({
      credentials: { email, password },
      client_app_id: AUTH_APP_ID,
      code_challenge: challenge.code_challenge,
      challenge_time: challenge.challenge_time,
      nonce: `e2e-nonce-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      scope: DEFAULT_AUTH_SCOPE,
    }));
}

interface CrossSiteAttempt {
  readonly label: string;
  readonly status: 403 | 415;
  readonly request: (url: string, body: Record<string, unknown>) => Partial<Cypress.RequestOptions>;
}

/** What another site can make a browser send, and what each must answer. */
const CROSS_SITE_ATTEMPTS: readonly CrossSiteAttempt[] = [
  {
    // <form enctype="text/plain"> / fetch(url, { mode: "no-cors", body: string })
    label: "text/plain JSON",
    status: 415,
    request: (url, body) => ({
      url,
      body: JSON.stringify(body),
      headers: { "content-type": "text/plain;charset=UTF-8", origin: FOREIGN_ORIGIN },
    }),
  },
  {
    // <form> with the JSON smuggled into a field
    label: "urlencoded form",
    status: 415,
    request: (url, body) => ({
      url,
      form: true,
      body: { [JSON.stringify(body)]: "" },
      headers: { origin: FOREIGN_ORIGIN },
    }),
  },
  {
    label: "JSON from another site",
    status: 403,
    request: (url, body) => ({ url, body, headers: { origin: FOREIGN_ORIGIN } }),
  },
  {
    label: "JSON from the opaque origin",
    status: 403,
    request: (url, body) => ({ url, body, headers: { origin: "null" } }),
  },
  {
    label: "JSON marked cross-site by fetch metadata",
    status: 403,
    request: (url, body) => ({ url, body, headers: { "sec-fetch-site": "cross-site" } }),
  },
  {
    label: "JSON from a sibling subdomain",
    status: 403,
    request: (url, body) => ({
      url,
      body,
      headers: { origin: siblingOrigin(), "sec-fetch-site": "same-site" },
    }),
  },
];

/** Sends every cross-site attempt and checks it was refused without a cookie. */
function expectCrossSiteAttemptsRefused(url: string, body: Record<string, unknown>): void {
  for (const attempt of CROSS_SITE_ATTEMPTS) {
    cy.request<AuthResponseBody>({
      method: "POST",
      failOnStatusCode: false,
      ...attempt.request(url, body),
    }).then((response) => {
      expect(response.status, `${url}: ${attempt.label}`).to.eq(attempt.status);
      expect(response.body.kind, `${url}: ${attempt.label} kind`).to.eq("failure");
      expect(response.body.authorization_code, `${url}: ${attempt.label} code`).to.be.undefined;
      expect(response.headers["set-cookie"], `${url}: ${attempt.label} cookies`).to.be.undefined;
    });
  }
  cy.getCookie(RefreshTokenCookieName(AUTH_APP_ID)).should("not.exist");
  cy.is_authenticated().should("eq", false);
}

describe("Login CSRF protection", () => {
  beforeEach(() => {
    cy.clearCookies();
  });

  it("refuses cross-site logins with valid credentials, and accepts the auth server's own", () => {
    cy.generate_random_test_user_credentials().then(({ email, password }) => {
      cy.create_and_login_as_regular_user_via_request({ email, password }).then((ok: boolean) => {
        expect(ok, "user created").to.be.true;
      });
      cy.logout_via_request();
      cy.clearCookies();

      // Six refusals plus the login below exceed the per-address login
      // budget (5 per 15 minutes) only if refusals were counted.
      cy.reset_rate_limit();
      authBody(email, password).then((body) => {
        expectCrossSiteAttemptsRefused("/api/auth/login", body);
      });

      authBody(email, password).then((body) => {
        cy.request<AuthResponseBody>({
          method: "POST",
          url: "/api/auth/login",
          body,
          headers: { origin: ownOrigin(), "sec-fetch-site": "same-origin" },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status, "same-origin login").to.eq(200);
          expect(response.body.kind).to.eq("authenticated");
          expect(response.body.authorization_code).to.be.a("string");
        });
      });
      cy.getCookie(RefreshTokenCookieName(AUTH_APP_ID)).should("exist");
      cy.is_authenticated().should("eq", true);
    });
  });

  it("refuses cross-site registrations without creating the account", () => {
    cy.generate_random_test_user_credentials().then(({ email, password }) => {
      cy.reset_rate_limit();
      authBody(email, password).then((body) => {
        expectCrossSiteAttemptsRefused("/api/auth/register", body);
      });

      // The address is still free: registering it for real succeeds.
      cy.create_and_login_as_regular_user_via_request({ email, password }).then((ok: boolean) => {
        expect(ok, "address still free after the refused registrations").to.be.true;
      });
    });
  });

  it("refuses cross-site MFA challenge completions before looking at the challenge", () => {
    cy.reset_rate_limit();
    const body = {
      challenge_id: UNKNOWN_CHALLENGE_ID,
      client_app_id: AUTH_APP_ID,
      proof: { type: "recovery_code", recovery_code: "aaaa-bbbb-cccc" },
    };
    expectCrossSiteAttemptsRefused("/api/auth/mfa/verify", body);

    // The same body from the auth server's own page reaches the handler,
    // which answers that the challenge does not exist.
    cy.request<AuthResponseBody>({
      method: "POST",
      url: "/api/auth/mfa/verify",
      body,
      headers: { origin: ownOrigin(), "sec-fetch-site": "same-origin" },
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status, "same-origin verify").to.eq(410);
      expect(response.body.kind).to.eq("challenge_expired");
    });
  });
});
