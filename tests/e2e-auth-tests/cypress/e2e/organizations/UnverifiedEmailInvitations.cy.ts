// Pins that an account whose e-mail address is unverified cannot join an
// organization on the strength of that address. Anyone can register
// "alice@victimcorp.com" without owning the mailbox; an owner who invites
// "alice@victimcorp.com" must not hand the invitation to that squatter.
//
//   POST  /api/organizations/[organization_id]/invitations
//         -> by e-mail: 201, made out to the address (the answer does not
//            say whether an account holds it, see
//            InvitationAccountEnumeration.cy.ts); only the account that
//            holds the address as its *verified* address sees it and may
//            answer it
//         -> by user id: 201, with `data.invitee.email_verified` telling the
//            owner the invitee cannot accept yet (and never their address)
//   GET   /api/organizations/[organization_id]/invitations
//         -> `invitee_email_verified` on the invitations by user id
//   PATCH /api/organizations/[organization_id]/invitations/[invitation_id]
//         -> an invitation by e-mail: 403 for the unverified account, as for
//            any other account, accept and decline alike
//         -> an invitation by user id: accept is 403
//            `error: email_verification_required` until the invitee verifies
//            their address (the invitation stays pending); decline is
//            allowed (it grants nothing)
//   POST  /api/organizations/[organization_id]/members (administrators)
//         -> by e-mail: 409 `error: email_not_verified`; by user id: 201

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

interface CreateInvitationResponseBody {
  success: boolean;
  error?: string;
  message?: string;
  data?: {
    invitation: { invitation_id: string; invitee_uid?: string; invitee_email?: string; status: string };
    invitee: { uid?: string; email?: string; email_verified?: boolean };
  };
}

interface InvitationListEntry {
  invitation_id: string;
  invitee_uid?: string;
  invitee_email?: string;
  invitee_email_verified?: boolean;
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

function myPendingInvitationIds(): Cypress.Chainable<string[]> {
  return cy
    .request<MyInvitationsResponseBody>("/api/me/invitations")
    .then((response) => (response.body.data?.invitations ?? []).map((i) => i.invitation_id));
}

describe("Organization invitations and unverified e-mail addresses", () => {
  it("keeps an invitation by e-mail from an account that has not verified the address", () => {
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

        // Created, made out to the address: nothing names the squatter's account.
        invite(organization_id, { input_mode: "email", identifier: squatter.email }).then((response) => {
          expect(response.status, "invite by e-mail").to.eq(201);
          expect(response.body.data?.invitee).to.deep.eq({ email: squatter.email });
          expect(response.body.data?.invitation.invitee_email).to.eq(squatter.email);
          expect(JSON.stringify(response.body), "the account is not named").to.not.include(squatter.uid);
          const invitation_id = response.body.data?.invitation.invitation_id ?? "";
          expect(invitation_id).to.not.eq("");

          // Another spelling of the address is the same invitation.
          invite(organization_id, { input_mode: "email", identifier: squatter.email.toUpperCase() }).then(
            (duplicate) => {
              expect(duplicate.status, "same address in capitals").to.eq(409);
              expect(duplicate.body.message).to.be.a("string").and.include("already a pending invitation");
            },
          );
          listInvitations(organization_id).then((invitations) => {
            expect(invitations, "one invitation").to.have.length(1);
            const entry = invitations[0];
            expect(entry?.invitee_email).to.eq(squatter.email);
            expect(entry).to.not.have.property("invitee_uid");
            expect(entry).to.not.have.property("invitee_email_verified");
          });

          // The squatter does not see it and cannot answer it, either way.
          cy.logout();
          loginAs(squatter);
          myPendingInvitationIds().then((ids) => {
            expect(ids, "not offered to the unverified account").to.not.include(invitation_id);
          });
          for (const action of ["accept", "decline"] as const) {
            respond(organization_id, invitation_id, action).then((refused) => {
              expect(refused.status, `${action} while unverified`).to.eq(403);
              expect(refused.body.success).to.eq(false);
              // The same refusal any other account gets: it is not theirs.
              expect(refused.body.error, "not the email_verification_required hint").to.eq(undefined);
            });
          }
          myRoleStatus(organization_id).should("eq", 404);

          // Verifying proves the mailbox is theirs: the invitation is theirs now.
          expectVerified(squatter.email);
          myPendingInvitationIds().then((ids) => {
            expect(ids, "offered once the address is verified").to.include(invitation_id);
          });
          respond(organization_id, invitation_id, "accept").then((accept) => {
            expect(accept.status, "accept once verified").to.eq(200);
            expect(accept.body.data?.invitation?.status).to.eq("accepted");
          });
          myRoleStatus(organization_id).should("eq", 200);
          cy.logout();

          loginAs(owner);
          listInvitations(organization_id).then((invitations) => {
            expect(invitations.find((i) => i.invitation_id === invitation_id)?.status).to.eq("accepted");
          });
          cy.delete_organization({ organization_id });
        });
      });
    });
  });

  it("makes an unverified invitee by user id wait for verification before accepting", () => {
    const organization_id = randomOrganizationId();
    registerUser().then((invitee) => {
      registerUser().then((owner) => {
        loginAs(owner);
        cy.create_organization_via_request({
          organization_id,
          name: `Unverified by uid ${organization_id}`,
        });

        // Created, and the owner is told the invitee cannot accept yet. The
        // invitee's address is not theirs to learn from a user id.
        invite(organization_id, { input_mode: "uid", identifier: invitee.uid }).then((response) => {
          expect(response.status).to.eq(201);
          expect(response.body.success).to.eq(true);
          expect(response.body.data?.invitee).to.deep.eq({ uid: invitee.uid, email_verified: false });
          expect(response.body.message).to.be.a("string").and.include("has not verified");
          expect(JSON.stringify(response.body), "no address by user id").to.not.include(invitee.email);
          const invitation_id = response.body.data?.invitation.invitation_id ?? "";
          expect(invitation_id).to.not.eq("");

          listInvitations(organization_id).then((invitations) => {
            const entry = invitations.find((i) => i.invitation_id === invitation_id);
            expect(entry?.status).to.eq("pending");
            expect(entry?.invitee_uid).to.eq(invitee.uid);
            expect(entry?.invitee_email_verified, "listed as unverified").to.eq(false);
            expect(entry).to.not.have.property("invitee_email");
          });

          // The unverified invitee cannot accept, and stays a non-member.
          cy.logout();
          loginAs(invitee);
          respond(organization_id, invitation_id, "accept").then((accept) => {
            expect(accept.status, "accept while unverified").to.eq(403);
            expect(accept.body.success).to.eq(false);
            expect(accept.body.error).to.eq("email_verification_required");
          });
          myRoleStatus(organization_id).should("eq", 404);
          myPendingInvitationIds().then((ids) => {
            expect(ids, "the invitation stays pending").to.include(invitation_id);
          });

          // Once the address is verified (proving the mailbox is theirs), the
          // same session may accept.
          expectVerified(invitee.email);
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
            expect(entry).to.not.have.property("invitee_email");
          });
          cy.delete_organization({ organization_id });
        });
      });
    });
  });

  it("lets an unverified invitee by user id decline", () => {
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
          cy.logout();

          loginAs(owner);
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
