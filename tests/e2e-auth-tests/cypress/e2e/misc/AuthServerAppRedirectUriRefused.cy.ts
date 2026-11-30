// Pins that the auth server's own (hardcoded) app accepts no
// `redirect_uri` at all, not even one on the auth server's own origin
// (auth-server/src/lib/oauth2/redirect-uri-validation-tier.ts). Its own
// sign-in binds no redirect_uri: the code is redeemed in the page that
// asked for it. A redirect_uri naming the app could therefore only send
// its code to some other page of the origin, where an attacker who
// started the flow with their own code verifier could pick it up from
// any page that leaks its URL and redeem it.
//
// Checked at every surface that validates a redirect_uri: GET
// /api/oidc/authorize, the POST /api/auth/login mint, the
// POST /api/auth/session/generate-authorization-code mint (signed in),
// and the /auth/login page. The first-party flow (no redirect_uri)
// keeps working.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";
import {
  type CodeChallengeWithDetails,
  DEFAULT_AUTH_SCOPE,
  PKCE_ProofKeyManager,
} from "@schemavaults/auth-common";

interface OidcErrorBody {
  error?: string;
}

interface AuthResponseBody {
  kind?: string;
  success?: boolean;
  message?: string;
  authorization_code?: string;
  error_id?: string;
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

function authServerOrigin(): string {
  return new URL(Cypress.config("baseUrl")!).origin;
}

/** Pages of the auth server's own origin a code must never be sent to. */
function sameOriginRedirectUris(): string[] {
  const origin = authServerOrigin();
  return [`${origin}/account`, `${origin}/docs`, `${origin}/`];
}

function createPkceChallenge(): Cypress.Chainable<CodeChallengeWithDetails> {
  const verifier = PKCE_ProofKeyManager.createCodeVerifier(Date.now());
  return cy.wrap<Promise<CodeChallengeWithDetails>, CodeChallengeWithDetails>(
    PKCE_ProofKeyManager.createCodeChallenge(verifier),
    { log: false },
  );
}

describe("the auth server's own app accepts no redirect_uri", () => {
  beforeEach(() => {
    cy.clearAllCookies();
    cy.reset_rate_limit();
  });

  it("GET /api/oidc/authorize refuses it without redirecting", () => {
    for (const redirect_uri of sameOriginRedirectUris()) {
      createPkceChallenge().then((challenge) => {
        cy.request<OidcErrorBody>({
          method: "GET",
          url: `/api/oidc/authorize?${new URLSearchParams({
            client_id: AUTH_APP_ID,
            redirect_uri,
            response_type: "code",
            scope: "openid",
            code_challenge: challenge.code_challenge,
            code_challenge_method: "S256",
            state: `e2e-state-${Date.now()}`,
          }).toString()}`,
          followRedirect: false,
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status, redirect_uri).to.eq(400);
          expect(response.body.error, `${redirect_uri}: error`).to.be.a("string")
            .and.not.be.empty;
          expect(response.headers["location"], `${redirect_uri}: no redirect`)
            .to.be.undefined;
        });
      });
    }
  });

  it("POST /api/auth/login refuses it before checking credentials, and still signs in without one", () => {
    const credentials = {
      email: `nobody-${Date.now()}@auth-server-app-redirect.example`,
      password: "NotARealPassword123!",
    };
    for (const redirect_uri of sameOriginRedirectUris()) {
      createPkceChallenge().then((challenge) => {
        cy.request<AuthResponseBody>({
          method: "POST",
          url: "/api/auth/login",
          failOnStatusCode: false,
          body: {
            credentials,
            client_app_id: AUTH_APP_ID,
            code_challenge: challenge.code_challenge,
            challenge_time: challenge.challenge_time,
            redirect_uri,
          },
        }).then((response) => {
          expect(response.status, redirect_uri).to.eq(400);
          expect(String(response.body.message)).to.include("not registered");
        });
      });
    }

    // The first-party flow binds no redirect_uri: past that check, only
    // the (unknown) credentials are refused.
    createPkceChallenge().then((challenge) => {
      cy.request<AuthResponseBody>({
        method: "POST",
        url: "/api/auth/login",
        failOnStatusCode: false,
        body: {
          credentials,
          client_app_id: AUTH_APP_ID,
          code_challenge: challenge.code_challenge,
          challenge_time: challenge.challenge_time,
          redirect_uri: null,
        },
      }).then((response) => {
        expect(response.status, "no redirect_uri").to.eq(401);
      });
    });
  });

  it("POST /api/auth/session/generate-authorization-code refuses it for a signed-in user", () => {
    cy.generate_random_test_user_credentials().then((credentials) => {
      cy.create_and_login_as_regular_user_via_request(credentials).then(
        (ok: boolean) => {
          expect(ok, "signed in").to.be.true;
          createPkceChallenge().then((challenge) => {
            const base = {
              client_app_id: AUTH_APP_ID,
              code_challenge: challenge.code_challenge,
              code_challenge_method: "S256",
              challenge_time: challenge.challenge_time,
              nonce: `e2e-nonce-${Date.now()}`,
              scope: DEFAULT_AUTH_SCOPE,
            };
            for (const redirect_uri of sameOriginRedirectUris()) {
              cy.request<AuthResponseBody>({
                method: "POST",
                url: "/api/auth/session/generate-authorization-code",
                failOnStatusCode: false,
                body: { ...base, redirect_uri },
              }).then((response) => {
                expect(response.status, redirect_uri).to.eq(400);
                expect(response.body.error_id, redirect_uri).to.eq(
                  "invalid_redirect_uri",
                );
                expect(response.body.authorization_code).to.be.undefined;
              });
            }
            cy.request<AuthResponseBody>({
              method: "POST",
              url: "/api/auth/session/generate-authorization-code",
              failOnStatusCode: false,
              body: base,
            }).then((response) => {
              expect(response.status, "no redirect_uri").to.eq(200);
              expect(response.body.authorization_code).to.be.a("string");
            });
          });
        },
      );
    });
  });

  it("the /auth/login page refuses to render for it", () => {
    createPkceChallenge().then((challenge) => {
      cy.intercept("POST", "**/api/auth/login").as("loginAttempt");
      cy.intercept(
        "POST",
        "**/api/auth/session/generate-authorization-code",
      ).as("mintAttempt");

      cy.visit(
        `/auth/login?${new URLSearchParams({
          app_id: AUTH_APP_ID,
          redirect_uri: `${authServerOrigin()}/account`,
          code_challenge: challenge.code_challenge,
          code_challenge_method: "S256",
          challenge_time: challenge.challenge_time.toString(),
          state: `e2e-state-${Date.now()}`,
        }).toString()}`,
        { failOnStatusCode: false },
      );

      cy.url({ timeout: 15000 }).should("include", "/error");
      cy.url().should("match", /[?&]error=4\d\d\b/);
      cy.get("input[name='email']").should("not.exist");
      cy.get("input[name='password']").should("not.exist");
      cy.get("@loginAttempt.all").should("have.length", 0);
      cy.get("@mintAttempt.all").should("have.length", 0);
    });
  });
});
