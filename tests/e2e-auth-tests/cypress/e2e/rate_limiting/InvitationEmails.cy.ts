// POST /api/organizations/[organization_id]/invitations sends e-mail on an
// owner's say-so, and anyone can create an organization and own it. Its
// budgets (auth-server/src/lib/rate-limit/rate-limit-configs.ts):
//
//   - per invitee, 5 a day: by user id, and separately by e-mail address
//     (counted for the address whether or not an account holds it, so the
//     429 says nothing about accounts). It counts invitations created, across
//     organizations, so invite -> revoke -> invite spends it too.
//   - per inviter, 30 an hour.
//   - per organization, 60 an hour, whoever of its owners (or a platform
//     administrator) sends them.
//
// cy.reset_rate_limit() clears these counters, and cy.login_via_request() /
// cy.register*() call it: nothing between the counted requests and the
// assertion may use them, so this spec signs in with a raw request where it
// has to switch users mid-count.

import { getAuthServerAppIdFromCypressEnv } from "@schemavaults/cypress-e2e-auth-tests-helper-commands";
import {
  type CodeChallengeWithDetails,
  DEFAULT_AUTH_SCOPE,
  PKCE_ProofKeyManager,
} from "@schemavaults/auth-common";

const AUTH_APP_ID = getAuthServerAppIdFromCypressEnv();

const INVITEE_BUDGET = 5;
const INVITER_BUDGET = 30;
const ORGANIZATION_BUDGET = 60;

interface InvitationResponseBody {
  success: boolean;
  message?: string;
  data?: { invitation?: { invitation_id: string; status: string } };
}

// Module marker: keeps this spec's top-level interfaces file-scoped.
export {};

interface User {
  email: string;
  password: string;
  uid: string;
}

/** Registers a fresh regular user with a verified address and logs them out. */
function registerUser(): Cypress.Chainable<User> {
  return cy.generate_random_test_user_credentials().then((credentials) =>
    cy
      .create_and_login_as_regular_user_via_request(credentials)
      .then((ok: boolean) => {
        expect(ok, "registration").to.be.true;
        cy.verify_email_via_request(credentials.email).then((verified: boolean) => {
          expect(verified, "email verified").to.be.true;
        });
        return cy.request({ method: "GET", url: `/api/auth/whoami/${AUTH_APP_ID}` });
      })
      .then((whoami) => {
        const uid: string = whoami.body.user.uid;
        cy.logout();
        return cy.wrap<User>({ ...credentials, uid }, { log: false });
      }),
  );
}

/** Signs in (resetting every rate limit, as cy.login_via_request() does). */
function loginAs(user: User): void {
  cy.login_via_request(user.email, user.password).then((ok: boolean) =>
    expect(ok, `login as ${user.email}`).to.be.true,
  );
}

/** Switches to `user` with a raw POST /api/auth/login, leaving the rate limits as they are. */
function switchToWithoutResettingRateLimits(user: User): void {
  cy.clearCookies();
  const verifier = PKCE_ProofKeyManager.createCodeVerifier(Date.now());
  cy.wrap<Promise<CodeChallengeWithDetails>, CodeChallengeWithDetails>(
    PKCE_ProofKeyManager.createCodeChallenge(verifier),
    { log: false },
  )
    .then((challenge) =>
      cy.request<{ kind?: string }>({
        method: "POST",
        url: "/api/auth/login",
        body: {
          credentials: { email: user.email, password: user.password },
          client_app_id: AUTH_APP_ID,
          code_challenge: challenge.code_challenge,
          challenge_time: challenge.challenge_time,
          nonce: `e2e-nonce-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          scope: DEFAULT_AUTH_SCOPE,
        },
      }),
    )
    .then((response) => {
      expect(response.body.kind, `signed in as ${user.email}`).to.eq("authenticated");
    });
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** An address no account is registered with. */
function unregisteredAddress(): string {
  return `nobody-${randomSuffix()}@example.com`;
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

/** Invites, expects the invitation to be created, and revokes it again. */
function inviteAndRevoke(
  organization_id: string,
  body: { input_mode: "email" | "uid"; identifier: string },
  label: string,
): void {
  invite(organization_id, body).then((response) => {
    expect(response.status, label).to.eq(201);
    const invitation_id: string = response.body.data?.invitation?.invitation_id ?? "";
    cy.request({
      method: "DELETE",
      url: `/api/organizations/${organization_id}/invitations/${invitation_id}`,
    }).then((revoked) => expect(revoked.status, `${label}: revoked`).to.eq(200));
  });
}

function expectRateLimitedResponse(response: Cypress.Response<unknown>, expectedLimit: number, what: string): void {
  expect(response.status, `${what}: rate-limited`).to.eq(429);
  expect(Number(response.headers["retry-after"]), `${what}: Retry-After`).to.be.greaterThan(0);
  expect(response.headers["x-ratelimit-limit"], `${what}: X-RateLimit-Limit`).to.eq(String(expectedLimit));
  expect(response.headers["x-ratelimit-remaining"], `${what}: X-RateLimit-Remaining`).to.eq("0");
  const body = response.body as { success?: boolean; message?: unknown };
  expect(body.success).to.eq(false);
  expect(body.message).to.be.a("string").and.not.eq("");
}

function pendingInvitationCount(organization_id: string): Cypress.Chainable<number> {
  return cy
    .request<{ data?: { invitations: { status: string }[] } }>(`/api/organizations/${organization_id}/invitations`)
    .then((response) => (response.body.data?.invitations ?? []).filter((i) => i.status === "pending").length);
}

describe("Organization invitation rate limits", () => {
  beforeEach(() => {
    cy.reset_rate_limit();
  });

  describe("per invitee by user id (5/day)", () => {
    it("counts invitations sent, across revocations and organizations", () => {
      const first_organization_id = `e2e-rl-inv-${randomSuffix()}`;
      const second_organization_id = `e2e-rl-inv-${randomSuffix()}`;
      registerUser().then((target) => {
        registerUser().then((owner) => {
          loginAs(owner);
          cy.create_organization_via_request({ organization_id: first_organization_id, name: "Invitee budget 1" });
          cy.create_organization_via_request({ organization_id: second_organization_id, name: "Invitee budget 2" });

          // invite -> revoke -> invite: every invitation is an e-mail.
          for (let i = 1; i <= INVITEE_BUDGET; i++) {
            inviteAndRevoke(
              first_organization_id,
              { input_mode: "uid", identifier: target.uid },
              `invitation ${i} of the user`,
            );
          }
          invite(first_organization_id, { input_mode: "uid", identifier: target.uid }).then((response) => {
            expectRateLimitedResponse(response, INVITEE_BUDGET, "invitation 6 of the user");
          });
          // The budget is the invitee's, not the organization's.
          invite(second_organization_id, { input_mode: "uid", identifier: target.uid }).then((response) => {
            expectRateLimitedResponse(response, INVITEE_BUDGET, "from another organization");
          });
          // Nothing was created by the refused requests.
          for (const organization_id of [first_organization_id, second_organization_id]) {
            pendingInvitationCount(organization_id).then((count) => {
              expect(count, `pending invitations of ${organization_id}`).to.eq(0);
            });
          }

          // Someone else can still be invited.
          invite(second_organization_id, { input_mode: "email", identifier: unregisteredAddress() }).then(
            (response) => expect(response.status, "another invitee").to.eq(201),
          );
          cy.delete_organization({ organization_id: first_organization_id });
          cy.delete_organization({ organization_id: second_organization_id });
        });
      });
    });
  });

  describe("per invited e-mail address (5/day)", () => {
    it("is spent the same way whether or not an account holds the address", () => {
      const organization_id = `e2e-rl-inv-${randomSuffix()}`;
      const unregistered = unregisteredAddress();
      registerUser().then((registered) => {
        registerUser().then((owner) => {
          loginAs(owner);
          cy.create_organization_via_request({ organization_id, name: "Address budget" });

          const refusals: unknown[] = [];
          for (const address of [registered.email, unregistered]) {
            for (let i = 1; i <= INVITEE_BUDGET; i++) {
              inviteAndRevoke(organization_id, { input_mode: "email", identifier: address }, `invitation ${i}`);
            }
            invite(organization_id, { input_mode: "email", identifier: address }).then((response) => {
              expectRateLimitedResponse(response, INVITEE_BUDGET, "invitation 6 of the address");
              refusals.push(response.body);
            });
            // Another spelling of the address has no budget of its own.
            invite(organization_id, { input_mode: "email", identifier: address.toUpperCase() }).then((response) => {
              expectRateLimitedResponse(response, INVITEE_BUDGET, "the address in capitals");
            });
          }
          cy.then(() => {
            expect(refusals[1], "no account vs an account: the same refusal").to.deep.eq(refusals[0]);
          });

          // The budget of the address is not the budget of the account that
          // holds it: sharing one would tell an owner which user id an
          // address belongs to.
          invite(organization_id, { input_mode: "uid", identifier: registered.uid }).then((response) => {
            expect(response.status, "the same person, by user id").to.eq(201);
          });
          cy.delete_organization({ organization_id });
        });
      });
    });
  });

  describe("per inviter (30/hour) and per organization (60/hour)", () => {
    it("refuses the inviter's 31st invitation and the organization's 61st", () => {
      const organization_id = `e2e-rl-inv-${randomSuffix()}`;
      registerUser().then((second_owner) => {
        registerUser().then((first_owner) => {
          loginAs(first_owner);
          cy.create_organization_via_request({ organization_id, name: "Inviter and organization budgets" });
          cy.logout();

          // A platform administrator may invite to any organization, and
          // makes the second user an owner of this one.
          cy.create_and_login_as_superuser_via_request().then((ok: boolean) => {
            expect(ok, "superuser login").to.be.true;
          });
          cy.request({
            method: "POST",
            url: `/api/organizations/${organization_id}/members`,
            body: { input_mode: "uid", identifier: second_owner.uid, role: "owner" },
          }).then((assigned) => expect(assigned.status, "second owner assigned").to.eq(201));

          // Counting starts here: no helper that resets the limits below.
          cy.reset_rate_limit();
          const inviteSomeone = (): Cypress.Chainable<Cypress.Response<InvitationResponseBody>> =>
            invite(organization_id, { input_mode: "email", identifier: unregisteredAddress() });

          // The administrator: 30 invitations, then refused as an inviter.
          for (let i = 1; i <= INVITER_BUDGET; i++) {
            inviteSomeone().then((response) => expect(response.status, `administrator ${i}`).to.eq(201));
          }
          inviteSomeone().then((response) => {
            expectRateLimitedResponse(response, INVITER_BUDGET, "the administrator's 31st invitation");
          });

          // The first owner has a budget of their own: 30 more, 60 for the organization.
          switchToWithoutResettingRateLimits(first_owner);
          for (let i = 1; i <= INVITER_BUDGET; i++) {
            inviteSomeone().then((response) => expect(response.status, `first owner ${i}`).to.eq(201));
          }

          // The second owner has sent nothing yet, but the organization has.
          switchToWithoutResettingRateLimits(second_owner);
          inviteSomeone().then((response) => {
            expectRateLimitedResponse(response, ORGANIZATION_BUDGET, "the organization's 61st invitation");
          });
          pendingInvitationCount(organization_id).then((count) => {
            expect(count, "invitations created").to.eq(ORGANIZATION_BUDGET);
          });

          // Their own organization is not affected by this one's budget.
          const own_organization_id = `e2e-rl-inv-${randomSuffix()}`;
          cy.create_organization_via_request({ organization_id: own_organization_id, name: "Own organization" });
          invite(own_organization_id, { input_mode: "email", identifier: unregisteredAddress() }).then(
            (response) => expect(response.status, "another organization").to.eq(201),
          );
          cy.delete_organization({ organization_id: own_organization_id });
          cy.delete_organization({ organization_id });
        });
      });
    });
  });
});
