// Pins the optional "Domains" section of the create API server dialog
// (`InitialApiServerDomainsFields` in @schemavaults/auth-ui):
//   - it always states that domain verification is required after creation;
//   - the domains travel in the POST /api/apis body (`initial_domains`, for
//     the environment picked in the section) and are registered with the
//     new API server, unverified: its page badges them as such;
//   - an invalid row is reported inline and sends no request.

interface CreateApiServerRequestBody {
  api_server_id?: string;
  initial_domains?: Array<{ domain: string; environment: string }>;
}

interface CreateApiServerResponseBody {
  success: boolean;
  resource_id?: string;
  domains?: Array<{ api_server_domain_ref_id: string; domain: string }>;
  domain_verifications?: Array<{ api_server_domain_ref_id: string; verified: boolean }>;
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const OPEN_BUTTON_ID = "open-create-api-server-dialog-button";
const DIALOG_CONTENT_ID = "create-api-server-dialog-content";
const SUBMIT_BUTTON_ID = "submit-create-api-server-form-button";
const NOTICE_ID = "create-api-server-domain-verification-notice";
const DOMAIN_INPUT_0 = "create-api-server-domain-input-0";
const DOMAIN_INPUT_1 = "create-api-server-domain-input-1";
const ADD_DOMAIN_BUTTON = "create-api-server-domain-add-button";

const ENVIRONMENT: string = Cypress.env("SCHEMAVAULTS_APP_ENVIRONMENT") ?? "test";
// Hosts under the special-use `.invalid` TLD never exist (RFC 6761 §6.4).
const ORIGIN = "https://create-api-dialog-domains.invalid";
const PATH_BASE_URL = `${ORIGIN}/api`;

/** See CreateApiServerOwnerField.cy.ts: the SDK sends JSON bodies as text/plain. */
function parseInterceptedBody(body: unknown): CreateApiServerRequestBody {
  return (typeof body === "string" ? JSON.parse(body) : body) as CreateApiServerRequestBody;
}

function openCreateApiServerDialog(): void {
  cy.visit("/admin/apis");
  cy.wait_for_page_hydration();
  cy.open_dialog_with_button(OPEN_BUTTON_ID, DIALOG_CONTENT_ID);
}

function fillApiServerName(api_server_name: string): void {
  cy.get(`input[name="api_server_name"]`).should("not.be.disabled").clear().type(api_server_name);
  cy.get(`textarea[name="api_server_description"]`)
    .should("not.be.disabled")
    .clear()
    .type(`${api_server_name} (initial domains E2E test)`);
}

describe("Create API server dialog: domains", () => {
  beforeEach(() => {
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
    });
  });

  it("notes that verification is required and registers the entered domains unverified", () => {
    cy.generate_random_code(10).then((code: string) => {
      openCreateApiServerDialog();
      fillApiServerName(`Initial Domains API ${code}`);

      // The section preselects the deployment's environment and always
      // states that the domains must be verified once the API server exists.
      cy.get(`#create-api-server-domain-environment-${ENVIRONMENT}`).should(
        "have.attr",
        "data-state",
        "checked",
      );
      // The section sits below the fold of the dialog's scroll container,
      // which Cypress counts as hidden until it is scrolled into view.
      cy.get(`#${NOTICE_ID}`)
        .scrollIntoView()
        .should("be.visible")
        .and("contain.text", "Domain verification is required after creation");

      cy.get(`#${DOMAIN_INPUT_0}`).type(ORIGIN);
      cy.get(`#${ADD_DOMAIN_BUTTON}`).click();
      cy.get(`#${DOMAIN_INPUT_1}`).type(PATH_BASE_URL);

      cy.intercept({ method: "POST", url: "**/api/apis", times: 1 }).as("createApiServerRequest");
      cy.get(`button#${SUBMIT_BUTTON_ID}`).should("not.be.disabled").click();
      cy.wait("@createApiServerRequest", { timeout: 20000, requestTimeout: 20000 }).then(
        (interception) => {
          expect(interception.response?.statusCode, "create API server status").to.eq(200);
          const body = parseInterceptedBody(interception.request.body);
          expect(body.initial_domains).to.deep.eq([
            { domain: ORIGIN, environment: ENVIRONMENT },
            { domain: PATH_BASE_URL, environment: ENVIRONMENT },
          ]);
          const response = interception.response?.body as CreateApiServerResponseBody;
          const api_server_id = body.api_server_id as string;
          expect(response.resource_id).to.eq(api_server_id);
          expect(
            (response.domain_verifications ?? []).map((v) => v.verified),
            "every domain starts unverified",
          ).to.deep.eq([false, false]);
          cy.get(`#${DIALOG_CONTENT_ID}`).should("not.exist");

          // The API server's page lists the domains with an Unverified badge.
          // The domains card sits below the fold of the page's scroll
          // container, so scroll each element into view before asserting
          // (as ApiServerDomainVerification.cy.ts does).
          cy.visit(`/apis/${api_server_id}`);
          cy.wait_for_page_hydration();
          expect(response.domains ?? [], "registered domains").to.have.length(2);
          for (const domain of response.domains ?? []) {
            cy.get(`[data-testid="api-server-domain-unverified-${domain.api_server_domain_ref_id}"]`)
              .scrollIntoView()
              .should("be.visible");
          }
          cy.get(`[data-testid="api-server-domains-verification-notice"]`).scrollIntoView().should("be.visible");

          cy.request({ method: "DELETE", url: `/api/apis/${api_server_id}` }).its("status").should("eq", 200);
        },
      );
    });
  });

  it("reports an invalid row inline and sends nothing", () => {
    cy.generate_random_code(10).then((code: string) => {
      openCreateApiServerDialog();
      fillApiServerName(`Invalid Domains API ${code}`);

      cy.intercept({ method: "POST", url: "**/api/apis" }).as("createApiServerRequest");
      cy.get(`#${DOMAIN_INPUT_0}`).type(`${ORIGIN}/api?version=2`);
      cy.get(`button#${SUBMIT_BUTTON_ID}`).should("not.be.disabled").click();

      cy.get(`#${DOMAIN_INPUT_0}`).should("have.attr", "aria-invalid", "true");
      cy.get(`#${DIALOG_CONTENT_ID}`).should("contain.text", "Domains must be an http(s) base URL");
      cy.get(`#${DIALOG_CONTENT_ID}`).should("be.visible");
      cy.get("@createApiServerRequest.all").should("have.length", 0);
    });
  });
});
