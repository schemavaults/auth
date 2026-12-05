// Pins that an account whose e-mail address is unverified cannot join an
// organization on the strength of that address. Anyone can register
// "alice@victimcorp.com" without owning the mailbox; before this rule, an
// owner who invited "alice@victimcorp.com" bound the invitation to the
// squatter's account, which could accept it and become a member.
//
//   POST  /api/organizations/[organization_id]/invitations
//         -> by e-mail: 409 `error: email_not_verified` while the account has
//            not verified that address; by user id: 201, with
//            `data.invitee.email_verified` telling the owner it is unverified
//   GET   /api/organizations/[organization_id]/invitations
//         -> `invitee_email_verified` on every entry
//   PATCH /api/organizations/[organization_id]/invitations/[invitation_id]
//         -> accept: 403 `error: email_verification_required` until the
//            invitee verifies their address (the invitation stays pending);
//            decline: allowed (it grants nothing)
//   POST  /api/organizations/[organization_id]/members (administrators)
//         -> by e-mail: 409 `error: email_not_verified`; by user id: 201

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

interface ErrorResponseBody {
  success: false;
  error?: string;
  message?: string;
}

interface CreateInvitationResponseBody {
  success: boolean;
  error?: string;
  message?: string;
  data?: {
    invitation: { invitation_id: string; invitee_uid: string; status: string };
    invitee: { uid: string; email: string; email_verified: boolean };
  };
}

interface InvitationListEntry {
  invitation_id: string;
  invitee_uid: string;
  invitee_email: string;
  invitee_email_verified: boolean;
  status: string;
}

interface ListInvitationsResponseBody {
  success: boolean;
  data?: { invitations: InvitationListEntry[] };
}

interface MyInvitationsResponseBody {
  success: boolean;
  data?: { invitations: { invitation_id: string; status: string }[] };
}

interface RespondToInvitationResponseBody {
  success: boolean;
  error?: string;
  message?: string;
  data?: { invitation?: { status: string } };
}

interface AssignMemberResponseBody {
  success: boolean;
  error?: string;
  data?: { member: { uid: string; email_verified?: boolean } };
}

interface MembersResponseBody {
  success: boolean;
  data?: { members: { uid: string }[] };
}

// Module marker: keeps this spec's top-level interfaces file-scoped.
export {};

interface User {
  email: string;
  password: string;
  uid: string;
}

/** Registers a fresh regular user (e-mail address unverified) and logs them out. */
function registerUser(): Cypress.Chainable<User> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy
      .create_and_login_as_regular_user_via_request(credentials)
      .then((ok: boolean) => {
        expect(ok, "registration").to.be.true;
        return cy.request({ method: "GET", url: `/api/auth/whoami/${AUTH_APP_ID}` });
      })
      .then((whoami) => {
        const uid: string = whoami.body.user.uid;
        cy.logout();
        return cy.wrap<User>({ ...credentials, uid }, { log: false });
      }),
  );
}

function loginAs(user: User): void {
  cy.login_via_request(user.email, user.password).then((ok: boolean) =>
    expect(ok, `login as ${user.email}`).to.be.true,
  );
}

function randomOrganizationId(): string {
  return `e2e-unverified-${Math.random().toString(36).slice(2, 10)}`;
}

function invite(
  organization_id: string,
  body: { input_mode: "email" | "uid"; identifier: string },
): Cypress.Chainable<Cypress.Response<CreateInvitationResponseBody>> {
  return cy.request<CreateInvitationResponseBody>({
    method: "POST",
    url: `/api/organizations/${organization_id}/invitations`,
    body,
    failOnStatusCode: false,
  });
}

function respond(
  organization_id: string,
  invitation_id: string,
  action: "accept" | "decline",
): Cypress.Chainable<Cypress.Response<RespondToInvitationResponseBody>> {
  return cy.request<RespondToInvitationResponseBody>({
    method: "PATCH",
    url: `/api/organizations/${organization_id}/invitations/${invitation_id}`,
    body: { action },
    failOnStatusCode: false,
  });
}

function listInvitations(organization_id: string): Cypress.Chainable<InvitationListEntry[]> {
  return cy
    .request<ListInvitationsResponseBody>(`/api/organizations/${organization_id}/invitations`)
    .then((response) => {
      expect(response.status).to.eq(200);
      return response.body.data?.invitations ?? [];
    });
}

function myRoleStatus(organization_id: string): Cypress.Chainable<number> {
  return cy
    .request({ url: `/api/me/organizations/${organization_id}/role`, failOnStatusCode: false })
    .its("status");
}

function expectVerified(email: string): void {
  cy.verify_email_via_request(email).then((verified: boolean) => {
    expect(verified, `${email} verified`).to.be.true;
  });
}

describe("Organization invitations and unverified e-mail addresses", () => {
  it("never binds an invitation by e-mail to an unverified account, and accepting waits for verification", () => {
    const organization_id = randomOrganizationId();
    // `squatter` registered an address and never verified it: as far as the
    // server knows, the mailbox may belong to someone else.
    registerUser().then((squatter) => {
      registerUser().then((owner) => {
        loginAs(owner);
        cy.create_organization_via_request({
          organization_id,
          name: `Unverified invitee ${organization_id}`,
        });

        // By e-mail address (in any letter case): refused, nothing created.
        for (const identifier of [squatter.email, squatter.email.toUpperCase()]) {
          invite(organization_id, { input_mode: "email", identifier }).then((response) => {
            expect(response.status, `invite ${identifier}`).to.eq(409);
            const body = response.body as unknown as ErrorResponseBody;
            expect(body.success).to.eq(false);
            expect(body.error).to.eq("email_not_verified");
            expect(body.message).to.be.a("string").and.include(squatter.email);
          });
        }
        listInvitations(organization_id).then((invitations) => {
          expect(
            invitations.some((i) => i.invitee_uid === squatter.uid),
            "no invitation was created",
          ).to.eq(false);
        });

        // By user id: created, and the owner is told the address is unverified.
        invite(organization_id, { input_mode: "uid", identifier: squatter.uid }).then((response) => {
          expect(response.status).to.eq(201);
          expect(response.body.success).to.eq(true);
          expect(response.body.data?.invitee).to.deep.eq({
            uid: squatter.uid,
            email: squatter.email,
            email_verified: false,
          });
          expect(response.body.message).to.be.a("string").and.include("has not verified");
          const invitation_id = response.body.data?.invitation.invitation_id ?? "";
          expect(invitation_id).to.not.eq("");

          listInvitations(organization_id).then((invitations) => {
            const entry = invitations.find((i) => i.invitation_id === invitation_id);
            expect(entry?.status).to.eq("pending");
            expect(entry?.invitee_email_verified, "listed as unverified").to.eq(false);
          });

          // The unverified invitee cannot accept, and stays a non-member.
          cy.logout();
          loginAs(squatter);
          respond(organization_id, invitation_id, "accept").then((accept) => {
            expect(accept.status, "accept while unverified").to.eq(403);
            expect(accept.body.success).to.eq(false);
            expect(accept.body.error).to.eq("email_verification_required");
          });
          myRoleStatus(organization_id).should("eq", 404);
          cy.request<MyInvitationsResponseBody>("/api/me/invitations").then((response) => {
            const pending = response.body.data?.invitations ?? [];
            expect(
              pending.some((i) => i.invitation_id === invitation_id),
              "the invitation stays pending",
            ).to.eq(true);
          });

          // Once the address is verified (proving the mailbox is theirs), the
          // same session may accept.
          expectVerified(squatter.email);
          respond(organization_id, invitation_id, "accept").then((accept) => {
            expect(accept.status, "accept once verified").to.eq(200);
            expect(accept.body.data?.invitation?.status).to.eq("accepted");
          });
          myRoleStatus(organization_id).should("eq", 200);
          cy.logout();

          loginAs(owner);
          listInvitations(organization_id).then((invitations) => {
            const entry = invitations.find((i) => i.invitation_id === invitation_id);
            expect(entry?.status).to.eq("accepted");
            expect(entry?.invitee_email_verified).to.eq(true);
          });
          cy.delete_organization({ organization_id });
        });
      });
    });
  });

  it("lets an unverified invitee decline, and invites them by e-mail once they verify", () => {
    const organization_id = randomOrganizationId();
    registerUser().then((invitee) => {
      registerUser().then((owner) => {
        loginAs(owner);
        cy.create_organization_via_request({
          organization_id,
          name: `Unverified decline ${organization_id}`,
        });
        invite(organization_id, { input_mode: "uid", identifier: invitee.uid }).then((response) => {
          expect(response.status).to.eq(201);
          const invitation_id = response.body.data?.invitation.invitation_id ?? "";
          cy.logout();

          // Declining grants nothing, so it needs no verified address.
          loginAs(invitee);
          respond(organization_id, invitation_id, "decline").then((decline) => {
            expect(decline.status, "decline while unverified").to.eq(200);
            expect(decline.body.data?.invitation?.status).to.eq("declined");
          });
          myRoleStatus(organization_id).should("eq", 404);
          expectVerified(invitee.email);
          cy.logout();

          // Verified now: the e-mail address names their account.
          loginAs(owner);
          invite(organization_id, { input_mode: "email", identifier: invitee.email }).then((again) => {
            expect(again.status, "invite by verified e-mail").to.eq(201);
            expect(again.body.data?.invitee).to.deep.eq({
              uid: invitee.uid,
              email: invitee.email,
              email_verified: true,
            });
          });
          cy.delete_organization({ organization_id });
        });
      });
    });
  });

  it("refuses administrators adding an unverified address by e-mail, but not by user id", () => {
    const organization_id = randomOrganizationId();
    registerUser().then((target) => {
      cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
        expect(ok, "superuser login").to.be.true;
      });
      cy.create_organization_via_request({
        organization_id,
        name: `Unverified assignment ${organization_id}`,
      });

      cy.request<AssignMemberResponseBody>({
        method: "POST",
        url: `/api/organizations/${organization_id}/members`,
        body: { input_mode: "email", identifier: target.email, role: "owner" },
        failOnStatusCode: false,
      }).then((response) => {
        expect(response.status, "assign by unverified e-mail").to.eq(409);
        expect(response.body.success).to.eq(false);
        expect(response.body.error).to.eq("email_not_verified");
      });
      cy.request<MembersResponseBody>(`/api/organizations/${organization_id}/members`).then((response) => {
        expect(
          (response.body.data?.members ?? []).some((m) => m.uid === target.uid),
          "not added",
        ).to.eq(false);
      });

      // A user id names the account itself: the administrator chose it.
      cy.request<AssignMemberResponseBody>({
        method: "POST",
        url: `/api/organizations/${organization_id}/members`,
        body: { input_mode: "uid", identifier: target.uid },
      }).then((response) => {
        expect(response.status, "assign by user id").to.eq(201);
        expect(response.body.data?.member.uid).to.eq(target.uid);
        expect(response.body.data?.member.email_verified).to.eq(false);
      });
      cy.delete_organization({ organization_id });
    });
  });
});
