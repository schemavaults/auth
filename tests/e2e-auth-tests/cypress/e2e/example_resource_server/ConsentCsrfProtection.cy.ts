// Pins the session CSRF protection of the endpoints that act on the auth
// server's session cookie to record a consent or mint an authorization code:
//   POST /api/apps/{app_id}/authorize
//   POST /api/auth/session/generate-authorization-code
//   POST /api/auth/device/approve
// The session cookie is SameSite=Strict, but browsers send it on requests
// from every sibling subdomain of the auth server (they are the same site).
// Without the check, a page on one could auto-submit a form recording the
// victim's consent to the attacker's app, then send the victim through a
// silent sign-in (`prompt=none`) that hands the attacker a code without a
// consent screen ever being shown. So:
//   - the cookie resolvers (auth-server/src/lib/api/auth-resolvers/
//     cookie-credential-guard.ts) refuse the session cookie on browser
//     requests whose `Origin` or `Sec-Fetch-Site` name another origin
//     (another site, a sibling subdomain, the opaque `null` origin) with 403
//     `cross_site_request`, with or without a body, before verifying it;
//   - these endpoints also refuse bodies an HTML form can send (text/plain,
//     urlencoded) with 415, for browsers that send neither header;
//   - after all of them the app is still not authorized, and a silent
//     sign-in still answers `consent_required`;
// while the auth server's own same-origin requests and non-browser callers
// (which send neither header, like every other spec's cy.request()) keep
// working. api_contract/CrossSiteCookieRequests.cy.ts pins the same rule for
// the rest of the API.
//
// The public example app is seeded in cypress.config.ts's before:run hook.

import {
  type CodeChallengeWithDetails,
  DEFAULT_AUTH_SCOPE,
  PKCE_ProofKeyManager,
} from "@schemavaults/auth-common";
import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const CLIENT_ID = "00000000-0000-0000-0000-000000000000";
const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();
const AUTHORIZE_ENDPOINT = "/api/oidc/authorize";
const FOREIGN_ORIGIN = "https://attacker.example";
const UNKNOWN_USER_CODE = "ZZZZ-ZZZZ";

interface RefusalBody {
  success?: boolean;
  error?: string;
  error_id?: string;
  message?: string;
  authorization_code?: string;
}

interface AppConsentStatusBody {
  authorized: boolean;
  consent_required: boolean;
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

function redirectUri(): string {
  const exampleAppUrl: string =
    Cypress.env("EXAMPLE_NEXTJS_RESOURCE_SERVER_URL") ||
    "http://example-nextjs-resource-server:3007";
  return `${new URL(exampleAppUrl).origin}/oauth2/callback`;
}

/** What the auth server's own consent screen sends (a same-origin fetch). */
const SAME_ORIGIN_HEADERS = (): Record<string, string> => ({
  origin: ownOrigin(),
  "sec-fetch-site": "same-origin",
});

interface CrossSiteAttempt {
  readonly label: string;
  readonly request: (url: string, body: Record<string, unknown>) => Partial<Cypress.RequestOptions>;
}

/** What a page on another origin can make a browser send, and what each must answer. */
const CROSS_SITE_ATTEMPTS: readonly CrossSiteAttempt[] = [
  {
    // <form enctype="text/plain"> / fetch(url, { mode: "no-cors", body: string })
    label: "text/plain JSON from a sibling subdomain",
    request: (url, body) => ({
      url,
      body: JSON.stringify(body),
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        origin: siblingOrigin(),
        "sec-fetch-site": "same-site",
      },
    }),
  },
  {
    // <form> with the JSON smuggled into a field
    label: "urlencoded form from another site",
    request: (url, body) => ({
      url,
      form: true,
      body: { [JSON.stringify(body)]: "" },
      headers: { origin: FOREIGN_ORIGIN },
    }),
  },
  {
    label: "JSON from a sibling subdomain",
    request: (url, body) => ({
      url,
      body,
      headers: { origin: siblingOrigin(), "sec-fetch-site": "same-site" },
    }),
  },
  {
    label: "JSON from a sibling subdomain (Origin only)",
    request: (url, body) => ({ url, body, headers: { origin: siblingOrigin() } }),
  },
  {
    label: "JSON from another site",
    request: (url, body) => ({ url, body, headers: { origin: FOREIGN_ORIGIN } }),
  },
  {
    label: "JSON from the opaque origin",
    request: (url, body) => ({ url, body, headers: { origin: "null" } }),
  },
  {
    label: "JSON marked cross-site by fetch metadata",
    request: (url, body) => ({ url, body, headers: { "sec-fetch-site": "cross-site" } }),
  },
];

/** Sends every cross-site attempt with the signed-in user's cookies and checks it was refused. */
function expectCrossSiteAttemptsRefused(url: string, body: Record<string, unknown>): void {
  for (const attempt of CROSS_SITE_ATTEMPTS) {
    cy.request<RefusalBody>({
      method: "POST",
      failOnStatusCode: false,
      ...attempt.request(url, body),
    }).then((response) => {
      expect(response.status, `${url}: ${attempt.label}`).to.eq(403);
      expect(response.body.success, `${url}: ${attempt.label} success`).to.eq(false);
      expect(response.body.error, `${url}: ${attempt.label} error`).to.eq("cross_site_request");
      expect(response.body.authorization_code, `${url}: ${attempt.label} code`).to.be.undefined;
    });
  }
  // A browser that sends neither header could still post a form: its body
  // is refused for what it is.
  cy.request<RefusalBody>({
    method: "POST",
    url,
    body: JSON.stringify(body),
    headers: { "content-type": "text/plain;charset=UTF-8" },
    failOnStatusCode: false,
  }).then((response) => {
    expect(response.status, `${url}: text/plain JSON without origin headers`).to.eq(415);
    expect(response.body.error).to.eq("unsupported_media_type");
  });
}

/** A fresh user, signed in to the auth server, with a verified e-mail address. */
function createSignedInUser(): void {
  cy.clearCookies();
  cy.generate_random_test_user_credentials().then((credentials) => {
    cy.create_and_login_as_regular_user_via_request(credentials).then((ok: boolean) => {
      expect(ok, "user created and signed in").to.be.true;
    });
    cy.verify_email_via_request(credentials.email).then((verified: boolean) => {
      expect(verified, "email verified").to.be.true;
    });
  });
}

function consentStatus(): Cypress.Chainable<AppConsentStatusBody> {
  return cy
    .request<AppConsentStatusBody>({
      method: "GET",
      url: `/api/apps/${CLIENT_ID}/check-authorization?scope=openid`,
    })
    .then((response) => {
      expect(response.status, "check-authorization status").to.eq(200);
      return response.body;
    });
}

function pkceChallenge(): Cypress.Chainable<CodeChallengeWithDetails> {
  const verifier = PKCE_ProofKeyManager.createCodeVerifier(Date.now());
  return cy.wrap<Promise<CodeChallengeWithDetails>, CodeChallengeWithDetails>(
    PKCE_ProofKeyManager.createCodeChallenge(verifier),
    { log: false },
  );
}

/** The silent sign-in an attacker would send the victim through (redirect not followed). */
function silentSignIn(state: string): Cypress.Chainable<URL> {
  return pkceChallenge().then((challenge) =>
    cy
      .request({
        method: "GET",
        url: `${AUTHORIZE_ENDPOINT}?${new URLSearchParams({
          client_id: CLIENT_ID,
          redirect_uri: redirectUri(),
          response_type: "code",
          code_challenge: challenge.code_challenge,
          code_challenge_method: "S256",
          state,
          scope: "openid",
          prompt: "none",
        }).toString()}`,
        followRedirect: false,
        failOnStatusCode: false,
      })
      .then((response) => {
        expect(response.status, "authorize status").to.eq(302);
        return new URL(response.headers["location"] as string);
      }),
  );
}

describe("Consent CSRF protection", () => {
  beforeEach(() => {
    cy.reset_rate_limit();
  });

  it("refuses cross-site consent, so a silent sign-in still asks for it", () => {
    createSignedInUser();
    const url = `/api/apps/${CLIENT_ID}/authorize`;

    expectCrossSiteAttemptsRefused(url, { scope: "openid" });

    // The body is optional: a bodyless or empty form post from a sibling
    // subdomain is refused all the same.
    cy.request<RefusalBody>({
      method: "POST",
      url,
      headers: { origin: siblingOrigin(), "sec-fetch-site": "same-site" },
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status, "bodyless sibling-subdomain post").to.eq(403);
      expect(response.body.error).to.eq("cross_site_request");
    });
    cy.request<RefusalBody>({
      method: "POST",
      url,
      body: "",
      headers: { "content-type": "text/plain", origin: siblingOrigin() },
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status, "empty text/plain sibling-subdomain post").to.eq(403);
      expect(response.body.error).to.eq("cross_site_request");
    });

    consentStatus().then((status) => {
      expect(status.authorized, "authorized after cross-site attempts").to.be.false;
      expect(status.consent_required, "consent required").to.be.true;
    });
    silentSignIn("s-after-csrf").then((location) => {
      expect(location.searchParams.get("error"), "silent sign-in error").to.eq("consent_required");
      expect(location.searchParams.has("code"), "no code").to.be.false;
    });

    // The auth server's own consent screen (same-origin fetch) still works,
    // and only then does the silent sign-in hand out a code.
    cy.request<RefusalBody>({
      method: "POST",
      url,
      body: { scope: "openid" },
      headers: SAME_ORIGIN_HEADERS(),
    }).then((response) => {
      expect(response.status, "same-origin consent").to.eq(200);
    });
    consentStatus().then((status) => {
      expect(status.authorized, "authorized after same-origin consent").to.be.true;
    });
    silentSignIn("s-consented").then((location) => {
      expect(location.searchParams.get("error"), "silent sign-in error").to.be.null;
      expect(location.searchParams.get("code"), "code").to.be.a("string");
    });
  });

  it("refuses cross-site authorization code mints", () => {
    createSignedInUser();
    const url = "/api/auth/session/generate-authorization-code";
    pkceChallenge().then((challenge) => {
      const body: Record<string, unknown> = {
        client_app_id: AUTH_APP_ID,
        code_challenge: challenge.code_challenge,
        code_challenge_method: "S256",
        challenge_time: challenge.challenge_time,
        scope: DEFAULT_AUTH_SCOPE,
      };
      expectCrossSiteAttemptsRefused(url, body);

      cy.request<RefusalBody>({
        method: "POST",
        url,
        body,
        headers: SAME_ORIGIN_HEADERS(),
      }).then((response) => {
        expect(response.status, "same-origin mint").to.eq(200);
        expect(response.body.authorization_code, "code").to.be.a("string");
      });
    });
  });

  it("refuses cross-site device approvals before looking up the code", () => {
    createSignedInUser();
    const url = "/api/auth/device/approve";
    const body = { user_code: UNKNOWN_USER_CODE };
    expectCrossSiteAttemptsRefused(url, body);

    // The same body from the auth server's own /device page reaches the
    // handler, which answers that no request holds the code.
    cy.request<RefusalBody>({
      method: "POST",
      url,
      body,
      headers: SAME_ORIGIN_HEADERS(),
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status, "same-origin approve").to.eq(404);
      expect(response.body.error_id).to.eq("invalid_user_code");
    });
  });
});
