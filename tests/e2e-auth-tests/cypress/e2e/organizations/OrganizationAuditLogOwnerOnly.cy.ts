// The organization audit log is owner-only: a plain `member` of an
// organization must not be able to read it, even though they can open the
// organization's own page.
//
// The rule is `isOrganizationOwnerOrPlatformAdmin()`
// (auth-server/src/app/api/organizations/[organization_id]/invitations/shared.ts),
// enforced in two places that this spec pins separately:
//   - GET /api/organizations/{organization_id}/audit-log
//     (.../audit-log/operation.ts) answers 403 before it looks at anything
//     else about the request;
//   - the /orgs/[organization_id]/audit-log page
//     (auth-server/src/app/(client)/(authenticated)/orgs/[organization_id]/audit-log/page.tsx)
//     repeats the check in its server component and redirects to
//     /error?error=403&error_id=forbidden.
//
// Existing coverage: organizations/AuditLogApi.cy.ts covers the owner's and a
// platform administrator's read, and misc/UnauthenticatedApiRequests.cy.ts the
// 401. organizations/NonMemberOrganizationApiAccess.cy.ts covers 403 for a
// non-member on the sibling organization endpoints, but not on the audit log,
// and no spec covered the authenticated-MEMBER-but-not-owner case — the
// boundary that decides whether every colleague in an organization can read
// who invited, removed and demoted whom.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

interface AssignMemberResponseBody {
  success: boolean;
  message: string;
  data?: { member: { uid: string; role: string } };
}

interface MyOrganizationsResponseBody {
  success: boolean;
  data?: { memberships: Array<{ organization_id: string; role: string }> };
}

interface AuditLogResponseBody {
  success: boolean;
  message?: string;
  data?: { entries: unknown[] };
}

// Module marker: keeps this spec's top-level interfaces file-scoped so they
// do not collide with same-named interfaces in other spec files.
export {};

describe("Organization audit log is owner-only", () => {
  /** Set by the shared setup below. */
  let organization_id: string;
  let member_email: string;
  let member_password: string;

  /**
   * Creates an organization owned by the superuser and adds a fresh regular
   * user to it with the plain `member` role (the only assignable non-owner
   * role), then leaves that member signed in.
   */
  function signInAsNonOwnerMemberOfAFreshOrganization(): void {
    cy.generate_random_test_user_credentials().then((credentials) => {
      member_email = credentials.email;
      member_password = credentials.password;

      cy.create_and_login_as_regular_user_via_request(credentials).then((created: boolean) => {
        expect(created, "regular user registration").to.be.true;
        // Joining an organization needs a verified e-mail address.
        cy.verify_email_via_request(credentials.email).then((verified: boolean) => {
          expect(verified, "member email verified").to.be.true;
        });

        cy.request<{ user: { uid: string } }>(`/api/auth/whoami/${AUTH_APP_ID}`).then((whoami) => {
          const member_uid: string = whoami.body.user.uid;
          cy.logout_via_request();

          cy.create_and_login_as_superuser_via_request().then((adminLoggedIn: boolean) => {
            expect(adminLoggedIn, "superuser login").to.be.true;

            cy.generate_random_code(12).then((randomCode: string) => {
              organization_id = `audit-owner-only-${randomCode.toLowerCase()}`;

              cy.create_organization_via_request({
                organization_id,
                name: `Audit Log Owner-Only Org ${randomCode}`,
              }).then(() => {
                // Platform administrators may add a member directly, which
                // keeps this setup out of the (slower) invitation UI flow.
                cy.request<AssignMemberResponseBody>({
                  method: "POST",
                  url: `/api/organizations/${organization_id}/members`,
                  body: { input_mode: "uid", identifier: member_uid, role: "member" },
                  failOnStatusCode: false,
                }).then((assigned) => {
                  expect(assigned.status, "adding the member should succeed").to.equal(201);
                  expect(assigned.body.data?.member.role, "assigned role").to.equal("member");
                });

                cy.logout_via_request();
                cy.login_via_request(member_email, member_password).then((ok: boolean) => {
                  expect(ok, "member login").to.be.true;
                });

                // Guards the two assertions below: the 403 they expect must
                // come from the member's ROLE, not from a failed setup that
                // left them outside the organization altogether.
                cy.request<MyOrganizationsResponseBody>("/api/me/organizations").then((mine) => {
                  const membership = (mine.body.data?.memberships ?? []).find(
                    (m) => m.organization_id === organization_id,
                  );
                  expect(membership, "the user is a member of the organization").to.not.be.undefined;
                  expect(membership?.role, "membership role").to.equal("member");
                });
              });
            });
          });
        });
      });
    });
  }

  it("refuses GET /api/organizations/:organization_id/audit-log for a non-owner member with 403", () => {
    signInAsNonOwnerMemberOfAFreshOrganization();

    cy.then(() => {
      cy.request<AuditLogResponseBody>({
        method: "GET",
        url: `/api/organizations/${organization_id}/audit-log`,
        failOnStatusCode: false,
      }).then((response) => {
        expect(response.status, "a plain member may not read the audit log").to.equal(403);
        expect(response.body).to.have.property("success", false);
        expect(response.body).to.not.have.property("data");
        expect(
          String(response.body.message ?? "").toLowerCase(),
          "the message should name the owner-only rule",
        ).to.include("owner");
      });
    });
  });

  it("redirects a non-owner member away from the /orgs/:organization_id/audit-log page with 403 forbidden", () => {
    signInAsNonOwnerMemberOfAFreshOrganization();

    cy.then(() => {
      // The member can open the organization's own page: only the audit log
      // sub-page is owner-only.
      cy.visit(`/orgs/${organization_id}`);
      cy.url().should("not.include", "/error");

      cy.visit(`/orgs/${organization_id}/audit-log`, { failOnStatusCode: false });
      cy.url().should("include", "/error");
      cy.url().should("include", "error=403");
      cy.url().should("include", "error_id=forbidden");
    });
  });
});
