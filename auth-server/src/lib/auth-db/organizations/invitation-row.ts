import type { OrganizationID } from "@schemavaults/auth-common";
import type {
  OrganizationInvitationDefinition,
  OrganizationInvitationStatus,
} from "./organization-invitation-definition";

/** BIGINT columns arrive as strings from some adapters. */
function toEpochMs(value: unknown): number {
  return typeof value === "number" ? value : Number.parseInt(String(value), 10);
}

/** The columns of ORGANIZATION_INVITATIONS, as a query returns them. */
export interface OrganizationInvitationColumns {
  invitation_id: string;
  organization_id: string;
  inviter_uid: string;
  invitee_uid: string | null;
  invitee_email: string | null;
  status: string;
  created_at: unknown;
  expires_at: unknown;
  responded_at?: unknown;
}

export const ORGANIZATION_INVITATION_COLUMNS = [
  "organization_invitations.invitation_id",
  "organization_invitations.organization_id",
  "organization_invitations.inviter_uid",
  "organization_invitations.invitee_uid",
  "organization_invitations.invitee_email",
  "organization_invitations.status",
  "organization_invitations.created_at",
  "organization_invitations.expires_at",
  "organization_invitations.responded_at",
] as const;

/** An ORGANIZATION_INVITATIONS row with its timestamps as numbers. */
export function toOrganizationInvitationDefinition(
  row: OrganizationInvitationColumns,
): OrganizationInvitationDefinition {
  return {
    invitation_id: row.invitation_id,
    organization_id: row.organization_id as OrganizationID,
    inviter_uid: row.inviter_uid,
    invitee_uid: row.invitee_uid ?? null,
    invitee_email: row.invitee_email ?? null,
    status: row.status as OrganizationInvitationStatus,
    created_at: toEpochMs(row.created_at),
    expires_at: toEpochMs(row.expires_at),
    responded_at: row.responded_at === null || row.responded_at === undefined ? null : toEpochMs(row.responded_at),
  };
}
