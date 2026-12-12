// `app_domain_ref_id` is the primary key of the `app_domains` table, so it is
// unique across every app. `DELETE /api/apps/{app_id}/domains/{ref_id}` must
// therefore scope the delete to the app named in the path: otherwise a manager
// of one app could detach a domain from an app they have no access to, which
// silently breaks that app's CORS origins and (where no explicit callback URLs
// are registered) its accepted `redirect_uri` origins.
//
// `removeAppDomain()` (auth-server/src/lib/auth-db/apps/app-registry/remove-app-domain.ts)
// filters on both `app_id` and `app_domain_ref_id`, and the operation answers
// 404 when nothing was deleted. This spec pins that behaviour at the wire.
//
// Both apps belong to the same user on purpose: the management guard passes for
// either path, so a failure here can only mean the ref id was not scoped to its
// owning app.

interface AppDomainRef {
  app_domain_ref_id: string;
  app_id: string;
  domain: string;
  environment: string;
  created_at: number;
  hardcoded: boolean;
}

interface ListAppDomainsResponseBody {
  success: boolean;
  message?: string;
  list?: AppDomainRef[];
}

interface MutationResponseBody {
  success: boolean;
  message?: string;
  resource_id?: string;
}

// Module marker: keeps this spec's top-level interfaces file-scoped so they do
// not collide with same-named interfaces in other spec files.
export {};

// crypto.randomUUID() is unavailable in the spec's browser context.
function generateV4Uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Math.random().toString(36) can be short, and an app id may not end with a
// hyphen, so pad before slicing.
function randomSlug(): string {
  return `${Math.random().toString(36)}0000000000`.slice(2, 12);
}

function randomAppId(suffix: string): string {
  return `e2e-dom-scope-${suffix}-${randomSlug()}`;
}

function createOwnApp(app_id: string): void {
  cy.request<MutationResponseBody>({
    method: "POST",
    url: "/api/apps",
    body: {
      app_id,
      app_name: `Domain scoping E2E ${app_id}`,
      app_description: "Created by AppDomainRefIdScopedToOwningApp.cy.ts",
      created_at: Date.now(),
      public: false,
      hardcoded: false,
      web: true,
    },
  }).then((response) => {
    expect(response.status, `app creation (${app_id})`).to.eq(200);
    expect(response.body.success).to.eq(true);
  });
}

describe("App domain ref ids are scoped to their owning app", () => {
  it("DELETE /api/apps/{app_id}/domains/{ref_id} answers 404 for a ref id belonging to another app, leaving the domain registered", () => {
    const victim_app_id = randomAppId("victim");
    const attacker_app_id = randomAppId("other");
    const app_domain_ref_id = generateV4Uuid();
    const environment: string =
      Cypress.env("SCHEMAVAULTS_APP_ENVIRONMENT") ?? "test";
    const domain = `https://domain-scope-${randomSlug()}.example.com`;

    cy.generate_random_test_user_credentials()
      .then((credentials) =>
        cy.create_and_login_as_regular_user_via_request(credentials),
      )
      .then((ok: boolean) => {
        expect(ok, "regular user registration + login").to.be.true;
      });

    // Two apps owned by the same user, so neither request is refused by the
    // app-management guard before the ref id is even looked at.
    createOwnApp(victim_app_id);
    createOwnApp(attacker_app_id);

    cy.request<MutationResponseBody>({
      method: "POST",
      url: `/api/apps/${victim_app_id}/domains`,
      body: {
        app_domain_ref_id,
        app_id: victim_app_id,
        domain,
        environment,
        created_at: Date.now(),
        hardcoded: false,
      },
    }).then((response) => {
      expect(response.status, "add domain to the victim app").to.eq(200);
      expect(response.body.success).to.eq(true);
    });

    // The ref id is unique across apps, so this names a real domain row — but
    // not one of this app's.
    cy.request<MutationResponseBody>({
      method: "DELETE",
      url: `/api/apps/${attacker_app_id}/domains/${app_domain_ref_id}`,
      failOnStatusCode: false,
    }).then((response) => {
      expect(
        response.status,
        "delete another app's domain ref id",
      ).to.eq(404);
      expect(response.body.success).to.eq(false);
    });

    // The victim app still has its domain.
    cy.request<ListAppDomainsResponseBody>({
      method: "GET",
      url: `/api/apps/${victim_app_id}/domains`,
    }).then((response) => {
      expect(response.status, "list the victim app's domains").to.eq(200);
      const list = response.body.list ?? [];
      expect(
        list.map((ref) => ref.app_domain_ref_id),
        "the domain survived the cross-app delete",
      ).to.include(app_domain_ref_id);
      const ref = list.find(
        (candidate) => candidate.app_domain_ref_id === app_domain_ref_id,
      );
      expect(ref?.app_id).to.eq(victim_app_id);
      expect(ref?.domain).to.eq(domain);
    });

    // Control: the same ref id does delete through its own app's path, so the
    // 404 above was the scoping guard and not an unrelated failure.
    cy.request<MutationResponseBody>({
      method: "DELETE",
      url: `/api/apps/${victim_app_id}/domains/${app_domain_ref_id}`,
    }).then((response) => {
      expect(response.status, "delete through the owning app").to.eq(200);
      expect(response.body.success).to.eq(true);
    });

    cy.request<ListAppDomainsResponseBody>({
      method: "GET",
      url: `/api/apps/${victim_app_id}/domains`,
    }).then((response) => {
      expect(response.status).to.eq(200);
      expect(
        (response.body.list ?? []).map((ref) => ref.app_domain_ref_id),
      ).to.not.include(app_domain_ref_id);
    });
  });
});
