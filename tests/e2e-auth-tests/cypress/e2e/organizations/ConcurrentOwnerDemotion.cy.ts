// Concurrent demotions must never leave an organization without an owner.
//
// PATCH /api/organizations/:organization_id/members/:uid/role refuses to
// demote an organization's last owner (LastOwnerDemotionProtection.cy.ts pins
// the sequential case). The check used to read the owner count and write the
// new role in separate statements, so owners demoted at the same moment all
// saw the others still in place and the organization lost every owner.
// `updateOrganizationMemberRole()` (auth-server/src/lib/auth-db/organizations/)
// now locks the organization's owner rows for the check and the write.
//
// Setup: the superuser creates an organization (becoming its owner) and adds
// three registered users to it as owners. Then, as the superuser, every
// owner's demotion is sent at once (window fetches: `cy.request` runs one at
// a time). Exactly one demotion must be refused with the last-owner 400, and
// exactly one owner must remain.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();
const ADDED_OWNERS = 3;

interface MembersResponseBody {
  success: boolean;
  data?: { members: Array<{ uid: string; role: string }> };
}

interface DemotionOutcome {
  uid: string;
  status: number;
  message: string;
}

// Module marker: keeps this spec's top-level interfaces file-scoped.
export {};

/** The signed-in user's uid. */
function currentUid(): Cypress.Chainable<string> {
  return cy
    .request<{ user: { uid: string } }>(`/api/auth/whoami/${AUTH_APP_ID}`)
    .then((response) => response.body.user.uid);
}

/** Registers a fresh regular user via request, logs them out, yields their uid. */
function registerUser(): Cypress.Chainable<string> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy
      .create_and_login_as_regular_user_via_request(credentials)
      .then((ok: boolean) => {
        expect(ok, "registration").to.be.true;
        return currentUid();
      })
      .then((uid: string) => {
        cy.logout();
        return cy.wrap(uid, { log: false });
      }),
  );
}

function loginAsSuperuser(): void {
  cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
    if (!ok) throw new Error("Failed to login as superuser");
  });
}

describe("Concurrent owner demotion", () => {
  it("demoting every owner at once leaves exactly one owner (one 400 'last owner')", () => {
    const organization_id = `e2e-concurrent-demote-${Math.random().toString(36).slice(2, 10)}`;
    const added_owner_uids: string[] = [];
    let refused_uid = "";

    Cypress._.times(ADDED_OWNERS, () => {
      registerUser().then((uid) => added_owner_uids.push(uid));
    });

    loginAsSuperuser();
    cy.create_organization_via_request({
      organization_id,
      name: `Concurrent demotion ${organization_id}`,
    });

    cy.then(() => {
      for (const uid of added_owner_uids) {
        cy.request({
          method: "POST",
          url: `/api/organizations/${organization_id}/members`,
          body: { input_mode: "uid", identifier: uid, role: "owner" },
        }).its("status").should("eq", 201);
      }
    });

    cy.request<MembersResponseBody>(`/api/organizations/${organization_id}/members`).then(
      (response) => {
        const owner_uids = (response.body.data?.members ?? [])
          .filter((m) => m.role === "owner")
          .map((m) => m.uid);
        expect(owner_uids, "the setup must produce four owners").to.have.lengthOf(
          ADDED_OWNERS + 1,
        );

        // Any same-origin page: the fetches below carry its session cookies.
        cy.visit(`/orgs/${organization_id}`);
        cy.window().then({ timeout: 30_000 }, (win) =>
          Promise.all(
            owner_uids.map((uid) =>
              win
                .fetch(`/api/organizations/${organization_id}/members/${uid}/role`, {
                  method: "PATCH",
                  credentials: "same-origin",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ role: "member" }),
                })
                .then(async (res) => ({
                  uid,
                  status: res.status,
                  message: String(((await res.json()) as { message?: unknown }).message),
                })),
            ),
          ).then((outcomes: DemotionOutcome[]) => {
            const refused = outcomes.filter((o) => o.status !== 200);
            expect(
              outcomes.filter((o) => o.status === 200),
              "all demotions but one succeed",
            ).to.have.lengthOf(ADDED_OWNERS);
            expect(refused, "exactly one demotion is refused").to.have.lengthOf(1);
            expect(refused[0]!.status).to.eq(400);
            expect(refused[0]!.message.toLowerCase()).to.include("last owner");
            refused_uid = refused[0]!.uid;
          }),
        );
      },
    );

    // The owner whose demotion was refused is the one left.
    cy.request<MembersResponseBody>(`/api/organizations/${organization_id}/members`).then(
      (response) => {
        const owner_uids = (response.body.data?.members ?? [])
          .filter((m) => m.role === "owner")
          .map((m) => m.uid);
        expect(owner_uids, "the organization keeps exactly one owner").to.deep.eq([refused_uid]);
      },
    );

    cy.delete_organization({ organization_id });
  });
});
