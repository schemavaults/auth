// Revoking invite codes: DELETE /api/admin/invite-codes/{invite_code} and the
// "Revoke Invite Code" action of the /admin/invite_codes page.
//
// A revoked code is refused by registration whatever uses it has left, while
// everything else about it stays: it is still listed (with revoked_at /
// revoked_by), keeps its max_uses, and the accounts that registered with it
// keep their accounts and still count as its usages.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";
import {
  type CodeChallengeWithDetails,
  DEFAULT_AUTH_SCOPE,
  PKCE_ProofKeyManager,
} from "@schemavaults/auth-common";

interface InviteCodeRecord {
  invite_code: string;
  created_at: number;
  max_uses: number;
  description?: string;
  created_by?: string;
  revoked_at?: number;
  revoked_by?: string;
}

interface RevokeInviteCodeResponseBody {
  success: boolean;
  message?: string;
  data?: {
    invite_code: InviteCodeRecord;
    already_revoked: boolean;
    usage_count: number;
  };
}

interface ListInviteCodesResponseBody {
  success: boolean;
  data?: { invite_codes: InviteCodeRecord[] };
}

interface InviteCodeUsagesResponseBody {
  success: boolean;
  data?: { invite_code: string; usage_count: number };
}

interface RegisterFailureBody {
  kind?: string;
  success?: boolean;
  message?: string;
}

// Module marker: keeps this spec's top-level interfaces file-scoped.
export {};

function revokeInviteCode(
  invite_code: string,
): Cypress.Chainable<Cypress.Response<RevokeInviteCodeResponseBody>> {
  return cy.request<RevokeInviteCodeResponseBody>({
    method: "DELETE",
    url: `/api/admin/invite-codes/${invite_code}`,
    failOnStatusCode: false,
  });
}

function findListedInviteCode(
  invite_code: string,
): Cypress.Chainable<InviteCodeRecord | undefined> {
  return cy
    .request<ListInviteCodesResponseBody>({
      method: "GET",
      url: "/api/admin/invite-codes",
    })
    .then((response): Cypress.Chainable<InviteCodeRecord | undefined> => {
      expect(response.status).to.eq(200);
      return cy.wrap(
        response.body.data?.invite_codes.find(
          (c) => c.invite_code === invite_code,
        ),
        { log: false },
      );
    });
}

function countUsages(invite_code: string): Cypress.Chainable<number | undefined> {
  return cy
    .request<InviteCodeUsagesResponseBody>({
      method: "GET",
      url: `/api/admin/invite-codes/${invite_code}/usages`,
    })
    .then((response): Cypress.Chainable<number | undefined> => {
      expect(response.status).to.eq(200);
      return cy.wrap(response.body.data?.usage_count, { log: false });
    });
}

/**
 * Posts a register request directly (mirroring cy.register_via_request)
 * so the response BODY can be asserted, not just the status.
 */
function registerRaw(
  email: string,
  password: string,
  invite_code: string,
): Cypress.Chainable<Cypress.Response<RegisterFailureBody>> {
  cy.reset_rate_limit();
  const verifier = PKCE_ProofKeyManager.createCodeVerifier(Date.now());
  return cy
    .wrap<Promise<CodeChallengeWithDetails>, CodeChallengeWithDetails>(
      PKCE_ProofKeyManager.createCodeChallenge(verifier),
      { log: false },
    )
    .then((challenge) =>
      cy.request<RegisterFailureBody>({
        method: "POST",
        url: "/api/auth/register",
        failOnStatusCode: false,
        body: {
          credentials: { email, password },
          client_app_id: getAuthServerAppIdFromCypressEnv(),
          code_challenge: challenge.code_challenge,
          challenge_time: challenge.challenge_time,
          nonce: `e2e-nonce-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          scope: DEFAULT_AUTH_SCOPE,
          invite_code,
        },
      }),
    );
}

describe("Revoking invite codes", () => {
  it("refuses registrations with the code and keeps counting its earlier usages", () => {
    cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
      expect(ok, "superuser login").to.be.true;
    });

    cy.generate_random_code(16).then((random: string) => {
      const invite_code = `e2e-revoke-${random}`;
      cy.create_invite_code_via_request(invite_code, 3);
      cy.logout_via_request();

      cy.generate_random_test_user_credentials().then((earlyUser) => {
        // One account registers with the code before it is revoked.
        cy.create_and_login_as_regular_user_via_request({
          ...earlyUser,
          invite_code,
        }).then((created: boolean) => {
          expect(created, "registration before the revocation").to.be.true;
        });
        cy.logout_via_request();

        cy.create_and_login_as_superuser_via_request();
        revokeInviteCode(invite_code).then((response) => {
          expect(response.status).to.eq(200);
          expect(response.body.success).to.eq(true);
          const data = response.body.data;
          expect(data?.already_revoked).to.eq(false);
          expect(data?.usage_count, "the account registered before").to.eq(1);
          expect(data?.invite_code.invite_code).to.eq(invite_code);
          expect(data?.invite_code.max_uses, "max_uses is left as created").to.eq(3);
          expect(data?.invite_code.revoked_at).to.be.a("number");
          expect(
            data?.invite_code.revoked_by,
            "revoked by the administrator who created it",
          ).to.eq(data?.invite_code.created_by);
        });

        // Still listed with its revocation, and its usage still counted.
        findListedInviteCode(invite_code).then((listed) => {
          expect(listed, "revoked code still listed").to.exist;
          expect(listed?.revoked_at).to.be.a("number");
          expect(listed?.revoked_by).to.be.a("string");
          expect(listed?.max_uses).to.eq(3);
        });
        countUsages(invite_code).should("eq", 1);
        cy.logout_via_request();

        // Registration refuses it, although two of its three uses are left.
        cy.generate_random_test_user_credentials().then((lateUser) => {
          registerRaw(lateUser.email, lateUser.password, invite_code).then(
            (response) => {
              expect(response.status).to.eq(400);
              expect(response.body.success).to.eq(false);
              expect(response.body.message).to.eq(
                "This invite code has been revoked",
              );
            },
          );
          cy.is_authenticated().should("be.false");
        });

        // The account registered before the revocation keeps working.
        cy.login_via_request(earlyUser.email, earlyUser.password).should(
          "be.true",
        );
        cy.logout_via_request();

        // The refused registration did not count as a usage.
        cy.create_and_login_as_superuser_via_request();
        countUsages(invite_code).should("eq", 1);
      });
    });
  });

  it("is idempotent: revoking again keeps the first revocation", () => {
    cy.create_and_login_as_superuser_via_request();
    cy.generate_random_code(16).then((random: string) => {
      const invite_code = `e2e-revoke-twice-${random}`;
      cy.create_invite_code_via_request(invite_code, 1);

      revokeInviteCode(invite_code).then((first) => {
        expect(first.status).to.eq(200);
        expect(first.body.data?.already_revoked).to.eq(false);
        expect(first.body.data?.usage_count).to.eq(0);
        const first_revoked_at = first.body.data?.invite_code.revoked_at;
        expect(first_revoked_at).to.be.a("number");

        revokeInviteCode(invite_code).then((second) => {
          expect(second.status).to.eq(200);
          expect(second.body.success).to.eq(true);
          expect(second.body.data?.already_revoked).to.eq(true);
          expect(second.body.data?.invite_code.revoked_at).to.eq(
            first_revoked_at,
          );
        });
      });
    });
  });

  it("answers 404 for a code that does not exist and 400 for a malformed one", () => {
    cy.create_and_login_as_superuser_via_request();

    revokeInviteCode("never-issued-e2e-revoke-code").then((response) => {
      expect(response.status).to.eq(404);
      expect(response.body.success).to.eq(false);
    });

    revokeInviteCode("bad!code").then((response) => {
      expect(response.status).to.eq(400);
      expect(response.body.success).to.eq(false);
    });
  });

  it("an administrator revokes a code from the invite codes page", () => {
    cy.create_and_login_as_superuser_via_request();
    cy.generate_random_code(16).then((random: string) => {
      const invite_code = `e2e-revoke-ui-${random}`;
      cy.create_invite_code_via_request(invite_code, 5);

      cy.visit("/admin/invite_codes");
      cy.wait_for_page_hydration();
      cy.get('input[placeholder="Filter invite codes..."]')
        .should("exist")
        .type(invite_code);

      cy.contains("tr", invite_code).within(() => {
        cy.get('[data-testid="invite-code-status"]').should("have.text", "Active");
        cy.get('[data-testid="invite-code-actions-button"]').click();
      });

      // The dropdown menu and the dialog render in portals outside the row.
      cy.get('[data-testid="revoke-invite-code-menu-item"]')
        .should("be.visible")
        .click();
      cy.get('[data-testid="revoke-invite-code-dialog"]')
        .should("be.visible")
        .and("contain.text", invite_code);
      cy.get('[data-testid="confirm-revoke-invite-code-button"]').click();

      cy.contains("Invite code revoked").should("be.visible");
      cy.get('[data-testid="revoke-invite-code-dialog"]').should("not.exist");
      cy.contains("tr", invite_code).within(() => {
        cy.get('[data-testid="invite-code-status"]').should(
          "have.text",
          "Revoked",
        );
        cy.get('[data-testid="invite-code-actions-button"]').click();
      });
      // A revoked code offers no register link and no revocation any more.
      cy.contains('[role="menuitem"]', "Count Uses").should("be.visible");
      cy.contains('[role="menuitem"]', "Copy Register Link").should("not.exist");
      cy.get('[data-testid="revoke-invite-code-menu-item"]').should("not.exist");

      findListedInviteCode(invite_code).then((listed) => {
        expect(listed?.revoked_at, "revoked on the server").to.be.a("number");
      });
    });
  });
});
