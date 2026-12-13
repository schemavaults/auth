import type { Kysely, Transaction } from "@schemavaults/dbh";
import type { AuthDatabase } from "../auth-database-types";
import type { OrganizationID } from "@schemavaults/auth-common";
import isUniqueViolation from "../is-unique-violation";
import type { InvitationInvitee } from "./invitation-invitee";
import type { OrganizationInvitationDefinition } from "./organization-invitation-definition";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface CreateOrganizationInvitationParams {
  organization_id: OrganizationID;
  inviter_uid: string;
  /** The account (by user id) or the e-mail address the invitation is made out to. */
  invitee: InvitationInvitee;
}

/** The organization already has a pending invitation for this invitee. */
export class PendingOrganizationInvitationExistsError extends Error {
  public constructor() {
    super("There is already a pending invitation for this invitee");
    this.name = "PendingOrganizationInvitationExistsError";
  }
}

/**
 * Creates a pending invitation, valid for seven days.
 *
 * An invitation made out to an e-mail address is stored the same way
 * whether or not an account holds the address: with the address and no
 * account. Whoever verifies that address may answer it (see
 * `mayRespondToInvitation()`).
 *
 * An earlier invitation of the same invitee that ran out without an answer
 * is marked expired first: it would otherwise still hold the "one pending
 * invitation per invitee" slot.
 *
 * @throws PendingOrganizationInvitationExistsError when an unexpired one is still pending
 */
export async function createOrganizationInvitation(
  db: Kysely<AuthDatabase> | Transaction<AuthDatabase>,
  params: CreateOrganizationInvitationParams,
  debug: boolean = false
): Promise<OrganizationInvitationDefinition> {
  const { organization_id, inviter_uid, invitee } = params;

  if (debug) {
    console.log(
      `[createOrganizationInvitation] Creating invitation for org=${organization_id}, inviter=${inviter_uid}, invitee by ${invitee.kind}`
    );
  }

  const now = Date.now();
  const invitation_id = crypto.randomUUID();
  const expires_at = now + SEVEN_DAYS_MS;

  const newInvitation: OrganizationInvitationDefinition = {
    invitation_id,
    organization_id,
    inviter_uid,
    invitee_uid: invitee.kind === "uid" ? invitee.uid : null,
    invitee_email: invitee.kind === "email" ? invitee.email : null,
    status: "pending",
    created_at: now,
    expires_at,
    responded_at: null,
  };

  try {
    const stale = db
      .updateTable("organization_invitations")
      .set({ status: "expired", responded_at: now })
      .where("organization_id", "=", organization_id)
      .where("status", "=", "pending")
      .where("expires_at", "<=", now);
    await (invitee.kind === "uid"
      ? stale.where("invitee_uid", "=", invitee.uid)
      : stale.where("invitee_uid", "is", null).where("invitee_email", "=", invitee.email)
    ).execute();

    await db
      .insertInto("organization_invitations")
      .values(newInvitation)
      .executeTakeFirstOrThrow();

    if (debug) {
      console.log(
        `[createOrganizationInvitation] Successfully created invitation: ${invitation_id}`
      );
    }

    return newInvitation;
  } catch (e: unknown) {
    if (isUniqueViolation(e)) {
      throw new PendingOrganizationInvitationExistsError();
    }
    console.error("[createOrganizationInvitation] Failed to create invitation:", e);
    throw new Error("Failed to create organization invitation", { cause: e });
  }
}

export default createOrganizationInvitation;
