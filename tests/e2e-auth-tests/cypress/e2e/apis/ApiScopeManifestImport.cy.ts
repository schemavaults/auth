// Importing a scope manifest in the console: PUT /api/apis/[api_server_id]/scopes
// takes the contents of an api-scopes.json file (the manifest a resource server
// syncs with `auth-server-sdk sync-scopes`) from a person who manages the API
// server, and runs the same additive sync as the resource-server endpoint:
// missing scopes are created (with the caller as created_by), changed ones
// updated, nothing deleted. `?dry_run=true` previews. The manifest's $schema is
// checked loosely: any auth server deployment's
// /json-schema/api-server-scopes.json is accepted (a manifest written for
// another, white-label deployment imports as it is), another schema is not.
//
// The "Import manifest" dialog on /apis/[api_server_id] (ImportApiScopeManifestDialog)
// checks a pasted or loaded manifest locally, previews the dry run and imports it.
//
// Each test creates its own API server, so no cleanup of shared scopes is needed.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();
const OTHER_DEPLOYMENT_SCHEMA = "https://auth.schemavaults.com/json-schema/api-server-scopes.json";

interface ManifestEntry {
  scope: string;
  description: string;
  allow_dynamic_clients?: boolean;
}

interface SyncedScope {
  scope: string;
  description: string;
  allow_dynamic_clients: boolean;
  previous?: { description?: string; allow_dynamic_clients?: boolean };
}

interface ImportResponseBody {
  success: boolean;
  error?: string;
  message?: string;
  data?: {
    api_server_id: string;
    dry_run: boolean;
    created: SyncedScope[];
    updated: SyncedScope[];
    unchanged: string[];
    not_in_manifest: { scope: string; description: string }[];
  };
}

interface StoredScope {
  api_server_scope_id: string;
  scope: string;
  description: string;
  allow_dynamic_clients: boolean;
  created_by: string | null;
}

// Module marker: keeps this spec's top-level declarations file-scoped.
export {};

const NOTES_READ: ManifestEntry = { scope: "notes:read", description: "Read your notes." };
const NOTES_WRITE: ManifestEntry = {
  scope: "notes:write",
  description: "Create, edit and delete your notes.",
  allow_dynamic_clients: false,
};
const LEGACY: ManifestEntry = { scope: "legacy:read", description: "Legacy read access." };

function randomId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 12)}`;
}

function loginAsSuperuser(): void {
  cy.is_authenticated().then((authenticated: boolean) => {
    if (authenticated) cy.logout();
  });
  cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
    if (!ok) throw new Error("Failed to login as superuser");
  });
}

/** As the signed-in superuser: a fresh, private API server. */
function createApiServer(): Cypress.Chainable<string> {
  const api_server_id = randomId("e2e-import");
  return cy
    .request({
      method: "POST",
      url: "/api/apis",
      body: {
        api_server_id,
        api_server_name: `Scope import ${api_server_id}`,
        api_server_description: "ApiScopeManifestImport.cy.ts",
        created_at: Date.now(),
        public: false,
        hardcoded: false,
      },
    })
    .then((response) => {
      expect(response.status, "create API server").to.eq(200);
      return api_server_id;
    });
}

function defineScope(api_server_id: string, entry: ManifestEntry): void {
  cy.request({ method: "POST", url: `/api/apis/${api_server_id}/scopes`, body: entry }).then(
    (response) => expect(response.status, `define ${entry.scope}`).to.eq(200),
  );
}

function putManifest(
  api_server_id: string,
  body: unknown,
  { dry_run }: { dry_run?: boolean } = {},
): Cypress.Chainable<Cypress.Response<ImportResponseBody>> {
  return cy.request<ImportResponseBody>({
    method: "PUT",
    url: `/api/apis/${api_server_id}/scopes${dry_run ? "?dry_run=true" : ""}`,
    body: body as Cypress.RequestBody,
    failOnStatusCode: false,
  });
}

/** Imports `manifest` and expects a 200. */
function importManifest(
  api_server_id: string,
  manifest: object,
  dry_run = false,
): Cypress.Chainable<NonNullable<ImportResponseBody["data"]>> {
  return putManifest(api_server_id, manifest, { dry_run }).then((response) => {
    expect(response.status, `import status (${JSON.stringify(response.body)})`).to.eq(200);
    expect(response.body.success).to.eq(true);
    expect(response.headers["cache-control"]).to.eq("no-store");
    const data = response.body.data;
    if (!data) throw new Error("Missing import result");
    expect(data.api_server_id).to.eq(api_server_id);
    expect(data.dry_run).to.eq(dry_run);
    return data;
  });
}

function listScopes(api_server_id: string): Cypress.Chainable<StoredScope[]> {
  return cy
    .request<{ success: boolean; list: StoredScope[] }>({ method: "GET", url: `/api/apis/${api_server_id}/scopes` })
    .then((response) => {
      expect(response.status, "list scopes").to.eq(200);
      return response.body.list;
    });
}

function signedInUid(): Cypress.Chainable<string> {
  return cy
    .request<{ user?: { uid?: string } }>({ method: "GET", url: `/api/auth/whoami/${AUTH_APP_ID}` })
    .then((response) => {
      const uid = response.body.user?.uid;
      if (typeof uid !== "string") throw new Error("whoami did not return the user's uid");
      return uid;
    });
}

describe("Importing an API scope manifest in the console", () => {
  beforeEach(() => {
    loginAsSuperuser();
  });

  describe("PUT /api/apis/:api_server_id/scopes", () => {
    it("previews without writing, imports as the caller and never deletes", () => {
      createApiServer().then((api_server_id) => {
        defineScope(api_server_id, LEGACY);
        const manifest = { $schema: OTHER_DEPLOYMENT_SCHEMA, scopes: [NOTES_READ, NOTES_WRITE] };

        importManifest(api_server_id, manifest, true).then((data) => {
          expect(data.created).to.deep.eq([{ ...NOTES_READ, allow_dynamic_clients: true }, NOTES_WRITE]);
          expect(data.updated).to.deep.eq([]);
          expect(data.unchanged).to.deep.eq([]);
          expect(data.not_in_manifest).to.deep.eq([LEGACY]);
        });
        listScopes(api_server_id).then((scopes) => {
          expect(scopes.map((scope) => scope.scope), "nothing written by the preview").to.deep.eq([LEGACY.scope]);
        });

        importManifest(api_server_id, manifest).then((data) => {
          expect(data.created.map((scope) => scope.scope)).to.deep.eq([NOTES_READ.scope, NOTES_WRITE.scope]);
        });
        signedInUid().then((uid) => {
          listScopes(api_server_id).then((scopes) => {
            expect(
              scopes.map(({ scope, allow_dynamic_clients, created_by }) => ({ scope, allow_dynamic_clients, created_by })),
              "kept, then created in manifest order by the importer",
            ).to.deep.eq([
              { scope: LEGACY.scope, allow_dynamic_clients: true, created_by: uid },
              { scope: NOTES_READ.scope, allow_dynamic_clients: true, created_by: uid },
              { scope: NOTES_WRITE.scope, allow_dynamic_clients: false, created_by: uid },
            ]);
          });
        });

        importManifest(api_server_id, {
          scopes: [{ ...NOTES_READ, description: "Read all of your notes." }, NOTES_WRITE],
        }).then((data) => {
          expect(data.created).to.deep.eq([]);
          expect(data.updated).to.deep.eq([
            {
              scope: NOTES_READ.scope,
              description: "Read all of your notes.",
              allow_dynamic_clients: true,
              previous: { description: NOTES_READ.description },
            },
          ]);
          expect(data.unchanged).to.deep.eq([NOTES_WRITE.scope]);
          expect(data.not_in_manifest.map((scope) => scope.scope)).to.deep.eq([LEGACY.scope]);
        });
      });
    });

    it("accepts any deployment's $schema and refuses other schemas and invalid manifests", () => {
      createApiServer().then((api_server_id) => {
        cy.request<{ $id?: string } | string>("/json-schema/api-server-scopes.json").then((response) => {
          const schema = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
          for (const $schema of [schema.$id, OTHER_DEPLOYMENT_SCHEMA, "./api-server-scopes.json"]) {
            importManifest(api_server_id, { $schema, scopes: [NOTES_READ] }, true);
          }
        });

        const invalidManifests: unknown[] = [
          { $schema: "https://json.schemastore.org/package.json", scopes: [NOTES_READ] },
          { $schema: "https://json-schema.org/draft/2020-12/schema", scopes: [NOTES_READ] },
          { scopes: [NOTES_READ, { ...NOTES_READ, description: "Again." }] },
          { scopes: [{ scope: "openid", description: "Reserved." }] },
          { scopes: [{ scope: "notes:share" }] },
          { scopes: [NOTES_READ], name: "my-package" },
          [NOTES_READ],
        ];
        for (const body of invalidManifests) {
          putManifest(api_server_id, body).then((response) => {
            expect(response.status, JSON.stringify(body)).to.eq(400);
            expect(response.body.error).to.eq("validation_error");
          });
        }
        listScopes(api_server_id).then((scopes) => {
          expect(scopes, "nothing written by refused manifests").to.deep.eq([]);
        });
      });

      putManifest(AUTH_APP_ID, { scopes: [NOTES_READ] }).then((response) => {
        expect(response.status, "hardcoded API server").to.eq(400);
      });
      putManifest(randomId("e2e-missing"), { scopes: [NOTES_READ] }).then((response) => {
        expect(response.status, "unknown API server").to.eq(404);
      });
    });

    it("lets only the API server's managers import", () => {
      createApiServer().then((api_server_id) => {
        cy.logout();
        putManifest(api_server_id, { scopes: [NOTES_READ] }, { dry_run: true }).then((response) => {
          expect(response.status, "no session").to.eq(401);
        });

        cy.generate_random_test_user_credentials().then((credentials) => {
          cy.create_and_login_as_regular_user(credentials).then((success: boolean) => {
            expect(success, "create_and_login_as_regular_user").to.be.true;
          });
        });
        for (const dry_run of [true, false]) {
          putManifest(api_server_id, { scopes: [NOTES_READ] }, { dry_run }).then((response) => {
            expect(response.status, `regular user, dry_run=${dry_run}`).to.eq(403);
          });
        }

        loginAsSuperuser();
        listScopes(api_server_id).then((scopes) => {
          expect(scopes, "nothing written by refused imports").to.deep.eq([]);
        });
      });
    });
  });

  describe("Import manifest dialog", () => {
    function openImportDialog(api_server_id: string): void {
      cy.visit(`/apis/${api_server_id}`);
      // The card is server-rendered: clicking before hydration opens nothing.
      cy.wait_for_page_hydration();
      cy.get('[data-testid="import-api-scope-manifest-button"]', { timeout: 20000 }).click();
      cy.get('[data-testid="import-api-scope-manifest-dialog"]', { timeout: 20000 }).should("be.visible");
    }

    function paste(text: string): void {
      cy.get('[data-testid="api-scope-manifest-input"]')
        .clear()
        .type(text, { parseSpecialCharSequences: false, delay: 0 });
    }

    it("previews and imports a pasted manifest written for another deployment", () => {
      createApiServer().then((api_server_id) => {
        defineScope(api_server_id, LEGACY);
        cy.intercept("PUT", `/api/apis/${api_server_id}/scopes*`).as("importManifest");
        openImportDialog(api_server_id);

        cy.get('[data-testid="apply-api-scope-manifest-button"]').should("be.disabled");
        paste(JSON.stringify({ $schema: OTHER_DEPLOYMENT_SCHEMA, scopes: [NOTES_READ, NOTES_WRITE] }, null, 2));
        cy.get('[data-testid="preview-api-scope-manifest-button"]').click();
        cy.wait("@importManifest").its("request.url").should("contain", "dry_run=true");

        cy.get('[data-testid="api-scope-manifest-preview"]', { timeout: 20000 }).should("be.visible");
        cy.get('[data-testid="api-scope-manifest-created"] [data-scope]')
          .then(($rows) => [...$rows].map((row) => row.getAttribute("data-scope")))
          .should("deep.equal", [NOTES_READ.scope, NOTES_WRITE.scope]);
        cy.get('[data-testid="api-scope-manifest-not-in-manifest"]').should("contain.text", LEGACY.scope);
        listScopes(api_server_id).then((scopes) => {
          expect(scopes.map((scope) => scope.scope), "nothing written by the preview").to.deep.eq([LEGACY.scope]);
        });

        cy.get('[data-testid="apply-api-scope-manifest-button"]').should("be.enabled").click();
        cy.wait("@importManifest").its("request.url").should("not.contain", "dry_run");
        cy.get('[data-testid="import-api-scope-manifest-dialog"]', { timeout: 20000 }).should("not.exist");
        cy.contains("Scope manifest imported").should("be.visible");
        cy.get('[data-testid="api-server-scope-row"]', { timeout: 20000 })
          .should("have.length", 3)
          .and("contain.text", NOTES_WRITE.scope);
      });
    });

    it("shows a manifest's problems without sending it, and loads a manifest file", () => {
      createApiServer().then((api_server_id) => {
        defineScope(api_server_id, NOTES_READ);
        let requests = 0;
        cy.intercept("PUT", `/api/apis/${api_server_id}/scopes*`, (request) => {
          requests += 1;
          request.continue();
        }).as("importManifest");
        openImportDialog(api_server_id);

        paste(JSON.stringify({ $schema: "https://json.schemastore.org/package.json", scopes: [NOTES_READ] }));
        cy.get('[data-testid="preview-api-scope-manifest-button"]').click();
        cy.get('[data-testid="api-scope-manifest-issues"] [data-path="$schema"]').should("be.visible");

        paste('{ "scopes": [ { "scope": "notes:read", ');
        cy.get('[data-testid="api-scope-manifest-issues"]').should("not.exist");
        cy.get('[data-testid="preview-api-scope-manifest-button"]').click();
        cy.get('[data-testid="api-scope-manifest-issues"]').should("contain.text", "Not valid JSON");

        paste(JSON.stringify({ scopes: [{ scope: "openid", description: "Reserved." }] }));
        cy.get('[data-testid="preview-api-scope-manifest-button"]').click();
        cy.get('[data-testid="api-scope-manifest-issues"] [data-path="scopes[0].scope"]').should("be.visible");
        cy.get('[data-testid="apply-api-scope-manifest-button"]').should("be.disabled");
        cy.then(() => expect(requests, "no request for a manifest refused locally").to.eq(0));

        // A file whose manifest matches what the API server defines: nothing to import.
        cy.get('[data-testid="api-scope-manifest-file-input"]').selectFile(
          {
            contents: Cypress.Buffer.from(JSON.stringify({ $schema: OTHER_DEPLOYMENT_SCHEMA, scopes: [NOTES_READ] })),
            fileName: "api-scopes.json",
            mimeType: "application/json",
          },
          { force: true },
        );
        cy.get('[data-testid="api-scope-manifest-input"]').should("contain.value", OTHER_DEPLOYMENT_SCHEMA);
        cy.get('[data-testid="preview-api-scope-manifest-button"]').click();
        cy.wait("@importManifest");
        cy.get('[data-testid="api-scope-manifest-no-changes"]', { timeout: 20000 }).should("be.visible");
        cy.get('[data-testid="api-scope-manifest-unchanged"]').should("contain.text", NOTES_READ.scope);
        cy.get('[data-testid="apply-api-scope-manifest-button"]').should("be.disabled");
      });
    });
  });
});
