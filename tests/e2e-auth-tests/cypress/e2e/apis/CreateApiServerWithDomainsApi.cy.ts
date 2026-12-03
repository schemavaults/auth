// POST /api/apis with `initial_domains`
// (`schemaVaultsApiServerCreationRequestSchema` in @schemavaults/app-definitions):
//   - the domains (http(s) base URLs, a path allowed) are registered with the
//     API server in the environments given, stored in canonical form
//     (lowercase origin, no default port, no trailing slash);
//   - every one starts unverified: the response's `domain_verifications`
//     (index-aligned with `domains`) and GET /api/apis/:id/domains name the
//     DNS TXT record that verifies it;
//   - a domain with a query or without a scheme, a duplicate (compared
//     canonically) or an unknown environment is a 400 and creates nothing;
//   - a taken API server id is a 409 and leaves that API server's domains
//     untouched (the row and its domains are written in one transaction).

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();
const TXT_RECORD_VALUE = new RegExp(`^${AUTH_APP_ID}-domain-verification=[0-9a-f]{32}$`);

interface DomainRef {
  api_server_domain_ref_id: string;
  api_server_id: string;
  domain: string;
  environment: string;
}

interface DomainVerification {
  api_server_domain_ref_id: string;
  verified: boolean;
  verified_at: number | null;
  verification_method: string | null;
  dns_txt_record: { name: string; value: string } | null;
}

interface CreateResponseBody {
  success: boolean;
  message?: string;
  resource_id?: string;
  domains?: DomainRef[];
  domain_verifications?: DomainVerification[];
}

interface ListDomainsResponseBody {
  success: boolean;
  list: DomainRef[];
  verifications: DomainVerification[];
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const ENVIRONMENT: string = Cypress.env("SCHEMAVAULTS_APP_ENVIRONMENT") ?? "test";
const OTHER_ENVIRONMENT: string = ENVIRONMENT === "production" ? "staging" : "production";
// Hosts under the special-use `.invalid` TLD never exist (RFC 6761 §6.4).
const HOST = "create-api-with-domains.invalid";
const ORIGIN = `https://${HOST}`;

function randomApiServerId(): string {
  return `e2e-api-domains-${Math.random().toString(36).slice(2, 12)}`;
}

function apiServerBody(api_server_id: string, extra: Record<string, unknown> = {}) {
  return {
    api_server_id,
    api_server_name: `Create with domains ${api_server_id}`,
    api_server_description: "Created by CreateApiServerWithDomainsApi.cy.ts",
    created_at: Date.now(),
    public: false,
    hardcoded: false,
    ...extra,
  };
}

function listDomains(api_server_id: string): Cypress.Chainable<ListDomainsResponseBody> {
  return cy
    .request<ListDomainsResponseBody>({ method: "GET", url: `/api/apis/${api_server_id}/domains` })
    .then((response) => {
      expect(response.status, "list domains").to.eq(200);
      return cy.wrap(response.body, { log: false });
    });
}

function deleteApiServer(api_server_id: string): void {
  cy.request({ method: "DELETE", url: `/api/apis/${api_server_id}` }).its("status").should("eq", 200);
}

function expectRefusedAndNotCreated(body: Record<string, unknown>, label: string): void {
  cy.request<CreateResponseBody>({
    method: "POST",
    url: "/api/apis",
    body,
    failOnStatusCode: false,
  }).then((response) => {
    expect(response.status, label).to.eq(400);
    expect(response.body.success, `${label}: success flag`).to.eq(false);
  });
  cy.request({ method: "GET", url: `/api/apis/${body["api_server_id"]}`, failOnStatusCode: false })
    .its("status")
    .should("eq", 404);
}

describe("POST /api/apis with initial domains", () => {
  beforeEach(() => {
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
    });
  });

  it("registers the domains unverified, in canonical form, and names the TXT records that verify them", () => {
    const api_server_id = randomApiServerId();
    cy.request<CreateResponseBody>({
      method: "POST",
      url: "/api/apis",
      body: apiServerBody(api_server_id, {
        initial_domains: [
          // Stored as the canonical origin.
          { domain: `https://Create-API-With-Domains.invalid:443/`, environment: ENVIRONMENT },
          // A base URL with a path keeps it (without the trailing slash).
          { domain: `${ORIGIN}/api/`, environment: OTHER_ENVIRONMENT },
        ],
      }),
    }).then((response) => {
      expect(response.status, "create status").to.eq(200);
      expect(response.body.resource_id).to.eq(api_server_id);
      const domains = response.body.domains ?? [];
      const verifications = response.body.domain_verifications ?? [];
      expect(
        domains.map(({ domain, environment }) => ({ domain, environment })),
        "domains in the order requested",
      ).to.deep.eq([
        { domain: ORIGIN, environment: ENVIRONMENT },
        { domain: `${ORIGIN}/api`, environment: OTHER_ENVIRONMENT },
      ]);
      expect(verifications.map((v) => v.api_server_domain_ref_id), "index-aligned").to.deep.eq(
        domains.map((d) => d.api_server_domain_ref_id),
      );
      for (const verification of verifications) {
        expect(verification.verified, "starts unverified").to.eq(false);
        expect(verification.verified_at).to.eq(null);
        expect(verification.verification_method).to.eq(null);
        expect(verification.dns_txt_record?.name).to.eq(`_${AUTH_APP_ID}-domain-verification.${HOST}`);
        expect(verification.dns_txt_record?.value).to.match(TXT_RECORD_VALUE);
      }

      listDomains(api_server_id).then((listed) => {
        expect(
          listed.list.map(({ domain, environment }) => `${environment} ${domain}`).sort(),
        ).to.deep.eq([`${ENVIRONMENT} ${ORIGIN}`, `${OTHER_ENVIRONMENT} ${ORIGIN}/api`].sort());
        expect(listed.verifications.every((v) => !v.verified), "listed as unverified").to.eq(true);
      });
    });

    deleteApiServer(api_server_id);
  });

  it("still creates an API server without any (the list is optional)", () => {
    const api_server_id = randomApiServerId();
    cy.request<CreateResponseBody>({ method: "POST", url: "/api/apis", body: apiServerBody(api_server_id) }).then(
      (response) => {
        expect(response.status).to.eq(200);
        expect(response.body.domains).to.deep.eq([]);
        expect(response.body.domain_verifications).to.deep.eq([]);
      },
    );
    listDomains(api_server_id).its("list").should("have.length", 0);
    deleteApiServer(api_server_id);
  });

  it("refuses invalid domains without creating the API server", () => {
    expectRefusedAndNotCreated(
      apiServerBody(randomApiServerId(), {
        initial_domains: [{ domain: `${ORIGIN}/api?version=2`, environment: ENVIRONMENT }],
      }),
      "domain with a query",
    );
    expectRefusedAndNotCreated(
      apiServerBody(randomApiServerId(), {
        initial_domains: [{ domain: HOST, environment: ENVIRONMENT }],
      }),
      "domain without a scheme",
    );
    expectRefusedAndNotCreated(
      apiServerBody(randomApiServerId(), {
        initial_domains: [
          { domain: ORIGIN, environment: ENVIRONMENT },
          { domain: `${ORIGIN.toUpperCase()}/`, environment: ENVIRONMENT },
        ],
      }),
      "the same domain twice",
    );
    expectRefusedAndNotCreated(
      apiServerBody(randomApiServerId(), {
        initial_domains: [{ domain: ORIGIN, environment: "nowhere" }],
      }),
      "unknown environment",
    );
  });

  it("answers 409 for a taken API server id and leaves that API server's domains untouched", () => {
    const api_server_id = randomApiServerId();
    cy.request({
      method: "POST",
      url: "/api/apis",
      body: apiServerBody(api_server_id, {
        initial_domains: [{ domain: ORIGIN, environment: ENVIRONMENT }],
      }),
    })
      .its("status")
      .should("eq", 200);

    cy.request({
      method: "POST",
      url: "/api/apis",
      failOnStatusCode: false,
      body: apiServerBody(api_server_id, {
        initial_domains: [{ domain: "https://hijack.invalid", environment: ENVIRONMENT }],
      }),
    })
      .its("status")
      .should("eq", 409);

    listDomains(api_server_id).then((listed) => {
      expect(listed.list.map((d) => d.domain)).to.deep.eq([ORIGIN]);
    });

    deleteApiServer(api_server_id);
  });
});
