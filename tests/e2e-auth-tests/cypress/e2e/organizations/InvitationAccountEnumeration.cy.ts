// Pins that organization invitations cannot be used to learn about accounts:
// anyone can create an organization and so become an "owner" who may invite.
//
//   - By e-mail address: the answer is the same whether the address belongs
//     to a verified account, an unverified account or nobody. That holds for
//     every place an owner could look: the response to the invitation, the
//     organization's invitation list, a second invitation (409), revoking
//     it, the organization's audit log and the owner's own audit log. None
//     of them names a user id.
//   - An invitation made out to an address nobody registered yet waits for
//     whoever registers and verifies it.
//   - By user id: the invitee's e-mail address is never returned, and a
//     pending invitation by user id does not answer for that account's
//     address (or the 409 would link the two).
//
// The response time cannot be pinned here; the handler looks no account up
// before it answers an invitation by address (the e-mail is sent after the
// response).

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

interface InvitationBody {
  invitation_id: string;
  organization_id: string;
  inviter_uid: string;
  invitee_uid?: string;
  invitee_email?: string;
  status: string;
  created_at: number;
  expires_at: number;
  responded_at: number | null;
}

interface InvitationResponseBody {
  success: boolean;
  error?: string;
  message?: string;
  data?: {
    invitation?: InvitationBody;
    invitee?: { uid?: string; email?: string; email_verified?: boolean };
  };
}

interface ListInvitationsResponseBody {
  success: boolean;
  data?: { invitations: (InvitationBody & { inviter_email: string; invitee_email_verified?: boolean })[] };
}

interface AuditLogParty {
  uid: string | null;
  email: string | null;
}

interface AuditLogResponseBody {
  success: boolean;
  data?: {
    entries: {
      event_type: string;
      actor: AuditLogParty | null;
      subject: AuditLogParty | null;
      details: Record<string, unknown> | null;
    }[];
  };
}

// Module marker: keeps this spec's top-level interfaces file-scoped.
export {};

interface User {
  email: string;
  password: string;
  uid: string;
}

/** Registers a fresh regular user, optionally verifies their address, and logs them out. */
function registerUser(options: { verified: boolean }): Cypress.Chainable<User> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy
      .create_and_login_as_regular_user_via_request(credentials)
      .then((ok: boolean) => {
        expect(ok, "registration").to.be.true;
        if (options.verified) {
          cy.verify_email_via_request(credentials.email).then((verified: boolean) => {
            expect(verified, "email verified").to.be.true;
          });
        }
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

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10);
}

function invite(
  organization_id: string,
  body: { input_mode: "email" | "uid"; identifier: string },
): Cypress.Chainable<Cypress.Response<InvitationResponseBody>> {
  return cy.request<InvitationResponseBody>({
    method: "POST",
    url: `/api/organizations/${organization_id}/invitations`,
    body,
    failOnStatusCode: false,
  });
}

function revoke(
  organization_id: string,
  invitation_id: string,
): Cypress.Chainable<Cypress.Response<InvitationResponseBody>> {
  return cy.request<InvitationResponseBody>({
    method: "DELETE",
    url: `/api/organizations/${organization_id}/invitations/${invitation_id}`,
    failOnStatusCode: false,
  });
}

function listInvitations(organization_id: string): Cypress.Chainable<Cypress.Response<ListInvitationsResponseBody>> {
  return cy.request<ListInvitationsResponseBody>(`/api/organizations/${organization_id}/invitations`);
}

function auditLog(url: string): Cypress.Chainable<Cypress.Response<AuditLogResponseBody>> {
  return cy.request<AuditLogResponseBody>(url);
}

/**
 * A response body with everything that legitimately differs between two
 * invitations (the address the inviter typed, ids, timestamps) replaced, so
 * that what is left must be equal for any two invited addresses.
 */
function withoutInvitationSpecifics(body: unknown, address: string): unknown {
  const text: string = JSON.stringify(body)
    .split(address)
    .join("<address>")
    .replace(/"invitation_id":"[^"]+"/g, '"invitation_id":"<id>"')
    .replace(/"(created_at|expires_at|responded_at)":\d+/g, '"$1":0');
  return JSON.parse(text);
}

describe("Organization invitations do not reveal accounts", () => {
  it("answers an invitation by e-mail the same way whether or not an account holds the address", () => {
    const organization_id = `e2e-enum-${randomSuffix()}`;
    const unregistered_address = `nobody-${randomSuffix()}@example.com`;
    registerUser({ verified: true }).then((verified) => {
      registerUser({ verified: false }).then((unverified) => {
        registerUser({ verified: true }).then((owner) => {
          loginAs(owner);
          cy.create_organization_via_request({ organization_id, name: `Enumeration ${organization_id}` });

          const addresses: readonly string[] = [verified.email, unverified.email, unregistered_address];
          const account_uids: readonly string[] = [verified.uid, unverified.uid];
          const expectNoAccountNamed = (body: unknown, where: string): void => {
            const text: string = JSON.stringify(body);
            for (const uid of account_uids) {
              expect(text, `${where} names no account`).to.not.include(uid);
            }
          };

          // 1. Creating the invitation.
          const created: unknown[] = [];
          const invitation_ids: string[] = [];
          for (const address of addresses) {
            invite(organization_id, { input_mode: "email", identifier: address }).then((response) => {
              expect(response.status, `invite ${address}`).to.eq(201);
              expect(response.body.data?.invitee).to.deep.eq({ email: address });
              expect(response.body.data?.invitation?.invitee_email).to.eq(address);
              expect(response.body.data?.invitation).to.not.have.property("invitee_uid");
              expect(response.body.data?.invitation?.status).to.eq("pending");
              expectNoAccountNamed(response.body, "the invitation response");
              created.push(withoutInvitationSpecifics(response.body, address));
              invitation_ids.push(response.body.data?.invitation?.invitation_id ?? "");
            });
          }
          cy.then(() => {
            expect(created[1], "unverified account vs verified account").to.deep.eq(created[0]);
            expect(created[2], "no account vs verified account").to.deep.eq(created[0]);
          });

          // 2. The invitation list.
          listInvitations(organization_id).then((response) => {
            expect(response.status).to.eq(200);
            const invitations = response.body.data?.invitations ?? [];
            expect(invitations).to.have.length(3);
            expectNoAccountNamed(response.body, "the invitation list");
            const listed: unknown[] = addresses.map((address) => {
              const entry = invitations.find((i) => i.invitee_email === address);
              expect(entry, `entry of ${address}`).to.not.eq(undefined);
              expect(entry?.status).to.eq("pending");
              expect(entry).to.not.have.property("invitee_uid");
              expect(entry).to.not.have.property("invitee_email_verified");
              return withoutInvitationSpecifics(entry, address);
            });
            expect(listed[1]).to.deep.eq(listed[0]);
            expect(listed[2]).to.deep.eq(listed[0]);
          });

          // 3. Inviting the same address again.
          const duplicates: unknown[] = [];
          for (const address of addresses) {
            invite(organization_id, { input_mode: "email", identifier: address }).then((response) => {
              expect(response.status, `second invitation of ${address}`).to.eq(409);
              duplicates.push(withoutInvitationSpecifics(response.body, address));
            });
          }
          cy.then(() => {
            expect(duplicates[1]).to.deep.eq(duplicates[0]);
            expect(duplicates[2]).to.deep.eq(duplicates[0]);
          });

          // 4. The audit logs: the organization's, and the inviter's own.
          for (const url of [
            `/api/organizations/${organization_id}/audit-log?event_type=organization.invitation_sent`,
            "/api/me/audit-log?event_type=organization.invitation_sent",
          ]) {
            auditLog(url).then((response) => {
              expect(response.status).to.eq(200);
              const entries = response.body.data?.entries ?? [];
              expect(entries, url).to.have.length(3);
              expectNoAccountNamed(response.body, url);
              for (const address of addresses) {
                const entry = entries.find((e) => e.subject?.email === address);
                expect(entry, `invitation_sent for ${address}`).to.not.eq(undefined);
                expect(entry?.subject).to.deep.eq({ uid: null, email: address });
                expect(entry?.details?.invitee_identified_by).to.eq("email");
              }
            });
          }

          // 5. Revoking.
          const revoked: unknown[] = [];
          cy.then(() => {
            addresses.forEach((address, index) => {
              revoke(organization_id, invitation_ids[index] ?? "").then((response) => {
                expect(response.status, `revoke the invitation of ${address}`).to.eq(200);
                expect(response.body.data?.invitation?.status).to.eq("revoked");
                expectNoAccountNamed(response.body, "the revocation response");
                revoked.push(withoutInvitationSpecifics(response.body, address));
              });
            });
          });
          cy.then(() => {
            expect(revoked[1]).to.deep.eq(revoked[0]);
            expect(revoked[2]).to.deep.eq(revoked[0]);
          });
          auditLog(
            `/api/organizations/${organization_id}/audit-log?event_type=organization.invitation_revoked`,
          ).then((response) => {
            const entries = response.body.data?.entries ?? [];
            expect(entries).to.have.length(3);
            expectNoAccountNamed(response.body, "the revocations in the audit log");
            for (const address of addresses) {
              expect(
                entries.find((e) => e.subject?.email === address)?.subject,
                `invitation_revoked for ${address}`,
              ).to.deep.eq({ uid: null, email: address });
            }
          });

          cy.delete_organization({ organization_id });
        });
      });
    });
  });

  it("holds an invitation by e-mail for whoever registers and verifies the address", () => {
    const organization_id = `e2e-enum-${randomSuffix()}`;
    registerUser({ verified: true }).then((owner) => {
      cy.generate_random_test_user_credentials().then((newcomer) => {
        loginAs(owner);
        cy.create_organization_via_request({ organization_id, name: `Waiting ${organization_id}` });
        // Nobody registered this address yet.
        invite(organization_id, { input_mode: "email", identifier: newcomer.email }).then((response) => {
          expect(response.status).to.eq(201);
          const invitation_id: string = response.body.data?.invitation?.invitation_id ?? "";
          cy.logout();

          const myInvitationIds = (): Cypress.Chainable<string[]> =>
            cy
              .request<{ data?: { invitations: { invitation_id: string }[] } }>("/api/me/invitations")
              .then((mine) => (mine.body.data?.invitations ?? []).map((i) => i.invitation_id));
          const respond = (action: "accept" | "decline"): Cypress.Chainable<Cypress.Response<InvitationResponseBody>> =>
            cy.request<InvitationResponseBody>({
              method: "PATCH",
              url: `/api/organizations/${organization_id}/invitations/${invitation_id}`,
              body: { action },
              failOnStatusCode: false,
            });

          // Registering the address is not enough: it may not be theirs.
          cy.create_and_login_as_regular_user_via_request(newcomer).then((ok: boolean) => {
            expect(ok, "registration").to.be.true;
          });
          myInvitationIds().then((ids) => expect(ids, "before verifying").to.not.include(invitation_id));
          respond("accept").then((refused) => expect(refused.status, "before verifying").to.eq(403));

          cy.verify_email_via_request(newcomer.email).then((verified: boolean) => {
            expect(verified, "email verified").to.be.true;
          });
          myInvitationIds().then((ids) => expect(ids, "after verifying").to.include(invitation_id));
          respond("accept").then((accepted) => {
            expect(accepted.status, "after verifying").to.eq(200);
            expect(accepted.body.data?.invitation?.status).to.eq("accepted");
          });
          cy.request({ url: `/api/me/organizations/${organization_id}/role`, failOnStatusCode: false })
            .its("status")
            .should("eq", 200);
          cy.logout();

          loginAs(owner);
          cy.delete_organization({ organization_id });
        });
      });
    });
  });

  it("never returns the e-mail address of an account invited by user id", () => {
    const organization_id = `e2e-enum-${randomSuffix()}`;
    registerUser({ verified: true }).then((target) => {
      registerUser({ verified: true }).then((owner) => {
        loginAs(owner);
        cy.create_organization_via_request({ organization_id, name: `By user id ${organization_id}` });
        const expectNoAddress = (body: unknown, where: string): void => {
          expect(JSON.stringify(body), `${where} does not return the invitee's address`).to.not.include(
            target.email,
          );
        };

        invite(organization_id, { input_mode: "uid", identifier: target.uid }).then((response) => {
          expect(response.status).to.eq(201);
          expect(response.body.data?.invitee).to.deep.eq({ uid: target.uid, email_verified: true });
          expect(response.body.data?.invitation?.invitee_uid).to.eq(target.uid);
          expect(response.body.data?.invitation).to.not.have.property("invitee_email");
          expectNoAddress(response.body, "the invitation response");
          const invitation_id: string = response.body.data?.invitation?.invitation_id ?? "";

          invite(organization_id, { input_mode: "uid", identifier: target.uid }).then((duplicate) => {
            expect(duplicate.status, "second invitation by user id").to.eq(409);
            expectNoAddress(duplicate.body, "the duplicate refusal");
          });
          listInvitations(organization_id).then((list) => {
            const entry = (list.body.data?.invitations ?? []).find((i) => i.invitation_id === invitation_id);
            expect(entry?.invitee_uid).to.eq(target.uid);
            expect(entry?.invitee_email_verified).to.eq(true);
            expectNoAddress(list.body, "the invitation list");
          });
          for (const url of [
            `/api/organizations/${organization_id}/audit-log`,
            "/api/me/audit-log?event_type=organization.invitation_sent",
          ]) {
            auditLog(url).then((log) => {
              const sent = (log.body.data?.entries ?? []).find(
                (e) => e.event_type === "organization.invitation_sent",
              );
              expect(sent?.subject, url).to.deep.eq({ uid: target.uid, email: null });
              expectNoAddress(log.body, url);
            });
          }

          // The pending invitation by user id does not answer for the
          // account's address: a 409 here would tell the owner that the
          // address belongs to that user id.
          invite(organization_id, { input_mode: "email", identifier: target.email }).then((by_address) => {
            expect(by_address.status, "the same person, by address").to.eq(201);
            expect(JSON.stringify(by_address.body)).to.not.include(target.uid);
            revoke(organization_id, by_address.body.data?.invitation?.invitation_id ?? "").then((revoked) => {
              expect(revoked.status).to.eq(200);
            });
          });

          revoke(organization_id, invitation_id).then((revoked) => {
            expect(revoked.status).to.eq(200);
            expect(revoked.body.data?.invitation?.invitee_uid).to.eq(target.uid);
            expectNoAddress(revoked.body, "the revocation response");
          });
          auditLog(
            `/api/organizations/${organization_id}/audit-log?event_type=organization.invitation_revoked`,
          ).then((log) => {
            const of_uid_invitation = (log.body.data?.entries ?? []).find(
              (e) => e.details?.invitation_id === invitation_id,
            );
            expect(of_uid_invitation?.subject).to.deep.eq({ uid: target.uid, email: null });
          });
          cy.delete_organization({ organization_id });
        });
      });
    });
  });
});
