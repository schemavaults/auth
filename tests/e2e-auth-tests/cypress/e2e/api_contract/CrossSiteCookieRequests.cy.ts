// Pins the session CSRF protection of the whole API
// (auth-server/src/lib/api/auth-resolvers/cookie-credential-guard.ts). The
// auth server's session cookies are SameSite=Strict, but browsers send them on
// requests from every sibling subdomain (one site), so a page on one could
// post a form that acts as the signed-in user. The cookie resolvers therefore
// refuse a cookie as the credential of a state-changing request (any method
// but GET / HEAD / OPTIONS) whose `Origin` or `Sec-Fetch-Site` name another
// origin: 403 `cross_site_request`, before the body is read, whatever its
// media type (also for the operations that accept `text/plain` JSON bodies,
// see TextPlainJsonBodies.cy.ts). Still accepted:
//   - the same requests from the auth server's own pages, and from
//     non-browser callers that send neither header (every other spec);
//   - reads (GET) from any origin;
//   - a cross-origin request whose `Authorization: Bearer` header carries the
//     credential (a page cannot make a browser send one): the cookie is
//     ignored, not refused.
// example_resource_server/ConsentCsrfProtection.cy.ts covers the consent and
// code-minting endpoints the attack was first found on.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

interface Envelope {
  success?: boolean;
  error?: string;
  message?: string;
}

interface TokenResponseBody {
  access_token?: string;
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

function ownOrigin(): string {
  return new URL(Cypress.config("baseUrl")!).origin;
}

/** A sibling subdomain of the auth server's host (same site, other origin). */
function siblingOrigin(): string {
  const url = new URL(ownOrigin());
  url.hostname = `evil.${url.hostname}`;
  return url.origin;
}

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const SIBLING = (): Record<string, string> => ({
  origin: siblingOrigin(),
  "sec-fetch-site": "same-site",
});
const SAME_ORIGIN = (): Record<string, string> => ({
  origin: ownOrigin(),
  "sec-fetch-site": "same-origin",
});

function send(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
): Cypress.Chainable<Cypress.Response<Envelope>> {
  return cy.request<Envelope>({
    method,
    url,
    headers,
    ...(body === undefined ? {} : { body }),
    failOnStatusCode: false,
  });
}

function expectCrossSiteRefusal(response: Cypress.Response<Envelope>, label: string): void {
  expect(response.status, label).to.eq(403);
  expect(response.body.success, `${label} success`).to.eq(false);
  expect(response.body.error, `${label} error`).to.eq("cross_site_request");
}

function organizationBody(organization_id: string): Record<string, unknown> {
  return { organization_id, name: `Cross-site org ${organization_id}`, created_at: Date.now() };
}

function appBody(app_id: string): Record<string, unknown> {
  return {
    app_id,
    app_name: `Cross-site app ${app_id}`,
    app_description: "CrossSiteCookieRequests.cy.ts",
    created_at: Date.now(),
    public: true,
    hardcoded: false,
    web: true,
  };
}

/** Redeems the session's refresh cookie for an auth-server-audience access token. */
function mintAuthServerAccessToken(): Cypress.Chainable<string> {
  return cy
    .request<TokenResponseBody>({
      method: "POST",
      url: "/api/oidc/token",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: AUTH_APP_ID,
        resource: Cypress.env("AUTH_SERVER_URL"),
        refresh_token_delivery: "http_only_cookie",
      }).toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Origin: ownOrigin(),
      },
    })
    .then((response) => {
      expect(response.status, "token endpoint status").to.eq(200);
      return response.body.access_token as string;
    });
}

describe("Session cookies on cross-site requests", () => {
  beforeEach(() => {
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) =>
      expect(ok, "superuser login").to.be.true,
    );
  });

  it("refuses a text/plain JSON form post from a sibling subdomain, without creating anything", () => {
    const organization_id = `xs-org-${suffix()}`;
    send(
      "POST",
      "/api/organizations",
      { ...SIBLING(), "content-type": "text/plain;charset=UTF-8" },
      JSON.stringify(organizationBody(organization_id)),
    ).then((response) => expectCrossSiteRefusal(response, "text/plain org from sibling"));

    // The organization does not exist: the same request from the auth
    // server's own page creates it.
    send(
      "POST",
      "/api/organizations",
      { ...SAME_ORIGIN(), "content-type": "text/plain;charset=UTF-8" },
      JSON.stringify(organizationBody(organization_id)),
    ).then((response) => {
      expect(response.status, "same-origin create").to.eq(200);
      cy.delete_organization({ organization_id });
    });
  });

  it("refuses POST and DELETE from other origins, and accepts them from its own pages", () => {
    const app_id = `xs-app-${suffix()}`;
    send("POST", "/api/apps", { origin: "https://attacker.example" }, appBody(app_id)).then(
      (response) => expectCrossSiteRefusal(response, "create app from another site"),
    );
    send("POST", "/api/apps", SAME_ORIGIN(), appBody(app_id)).then((response) => {
      expect(response.status, "same-origin create (the refused one created nothing)").to.eq(200);
    });

    send("DELETE", `/api/apps/${app_id}`, SIBLING()).then((response) =>
      expectCrossSiteRefusal(response, "delete app from sibling"),
    );
    send("GET", `/api/apps/${app_id}`, SIBLING()).then((response) => {
      expect(response.status, "the app survived, and reads stay open cross-site").to.eq(200);
    });
    send("DELETE", `/api/apps/${app_id}`, {}).then((response) => {
      expect(response.status, "non-browser delete").to.eq(200);
    });
  });

  it("refuses PUT and PATCH whatever the origin signal", () => {
    // Malformed bodies: were the cookie accepted, these would be 400s, and
    // nothing could change.
    const malformed = "{ not json";
    send(
      "PUT",
      "/api/user/profile",
      { "sec-fetch-site": "cross-site", "content-type": "application/json" },
      malformed,
    ).then((response) => expectCrossSiteRefusal(response, "PUT profile, fetch metadata only"));
    send(
      "PATCH",
      "/api/admin/settings/require_email_verification_for_third_party_apps",
      { origin: "null", "content-type": "application/json" },
      malformed,
    ).then((response) => expectCrossSiteRefusal(response, "PATCH setting, opaque origin"));
    send(
      "PATCH",
      "/api/admin/settings/require_email_verification_for_third_party_apps",
      { origin: siblingOrigin(), "content-type": "application/json" },
      malformed,
    ).then((response) => expectCrossSiteRefusal(response, "PATCH setting, sibling Origin only"));
  });

  it("ignores the cookie when an Authorization header carries the credential", () => {
    mintAuthServerAccessToken().then((access_token) => {
      const organization_id = `xs-bearer-org-${suffix()}`;
      send(
        "POST",
        "/api/organizations",
        { ...SIBLING(), authorization: `Bearer ${access_token}` },
        organizationBody(organization_id),
      ).then((response) => {
        expect(response.status, "cross-origin create with a bearer token").to.eq(200);
        cy.delete_organization({ organization_id });
      });
    });
  });
});
