import type { AuditLogParty } from "./audit-log-entry-schema";
import type { AuditEventType } from "./event-types";

/** How an invitation named its invitee: recorded as `details.invitee_identified_by`. */
export type InviteeIdentifiedBy = "uid" | "email";

type PartyRole = "actor" | "subject";

/**
 * The events whose actor and / or subject is the invitee of an invitation
 * that did not (or not yet) make them a member. Accepting an invitation
 * is not among them: the member list shows a member's user id and address
 * to the same people.
 */
const INVITEE_ROLES: Partial<Record<AuditEventType, readonly PartyRole[]>> = {
  "organization.invitation_sent": ["subject"],
  "organization.invitation_revoked": ["subject"],
  "organization.invitation_declined": ["actor", "subject"],
};

/** Which parties of an event of this type are an invitation's invitee. */
export function inviteeRolesOf(event_type: string): readonly PartyRole[] {
  return INVITEE_ROLES[event_type as AuditEventType] ?? [];
}

/**
 * How the invitation behind an event named its invitee. Events recorded
 * before invitations said so (and anything malformed) count as "uid": the
 * address is the half that identifies a person, so it is the one withheld
 * when in doubt.
 */
export function inviteeIdentifiedBy(details: unknown): InviteeIdentifiedBy {
  const value: unknown =
    typeof details === "object" && details !== null
      ? (details as Record<string, unknown>).invitee_identified_by
      : undefined;
  return value === "email" ? "email" : "uid";
}

/**
 * An invitee as anyone but the invitee may see them: by what the
 * invitation was made out to, and nothing else. Inviting a user id must
 * not reveal that account's e-mail address, and inviting an address must
 * not reveal which account (if any) holds it, here any more than in the
 * invitation endpoints' responses.
 */
export function redactInvitee(party: AuditLogParty | null, identified_by: InviteeIdentifiedBy): AuditLogParty | null {
  if (party === null) return null;
  const redacted: AuditLogParty =
    identified_by === "email" ? { uid: null, email: party.email } : { uid: party.uid, email: null };
  return redacted.uid === null && redacted.email === null ? null : redacted;
}
