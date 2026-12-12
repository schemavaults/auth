import "server-only";
import { after } from "next/server";
import type { OrganizationID } from "@schemavaults/auth-common";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { InvitationInvitee } from "@/lib/auth-db/organizations/invitation-invitee";
import { ServerlessDatabase } from "@/lib/auth-db/serverless-database";
import { getUserByEmail } from "@/lib/auth-db/users/get-user-by-email";
import { getUserByUID } from "@/lib/auth-db/users/get-user-by-uid";
import type { UserDocument } from "@/lib/auth-db/users/parse-user-document";
import { RedisCache } from "@/lib/redis";
import reportServerException from "@/lib/reportServerException";
import { sendTeamInvitationEmail } from "./send-team-invitation-emails";

export interface TeamInvitationEmailJob {
  organization_id: OrganizationID;
  inviter_uid: string;
  /** Who the invitation was made out to. */
  invitee: InvitationInvitee;
  invitation_id: string;
  /** For the ERRORS table, should the e-mail fail. */
  route: string;
}

/**
 * The account an invitation is e-mailed to, or null when there is nobody
 * to tell: an address no account holds, or one an account registered
 * without verifying it (which may not be that person's: the invitation
 * waits for whoever verifies the address).
 */
export async function findTeamInvitationEmailRecipient(
  db: Kysely<AuthDatabase>,
  invitee: InvitationInvitee,
): Promise<UserDocument | null> {
  if (invitee.kind === "uid") {
    return await getUserByUID(db, invitee.uid);
  }
  const account: UserDocument | null = await getUserByEmail(db, invitee.email);
  return account && account.email_verified === true ? account : null;
}

async function deliver(job: TeamInvitationEmailJob): Promise<void> {
  try {
    await using dbh = ServerlessDatabase.createDBH();
    const recipient: UserDocument | null = await findTeamInvitationEmailRecipient(dbh.db, job.invitee);
    if (!recipient) return;
    await using redis = RedisCache.createConnection();
    await sendTeamInvitationEmail({
      db: dbh.db,
      redis,
      organization_id: job.organization_id,
      inviter_uid: job.inviter_uid,
      invitee_uid: recipient.uid,
    });
  } catch (e: unknown) {
    // The invitation exists either way: its invitee finds it on their
    // organizations page.
    await reportServerException(e, {
      op_name: "sendTeamInvitationEmailAfterResponse",
      route: job.route,
      uid: job.inviter_uid,
      context: {
        organization_id: job.organization_id,
        invitation_id: job.invitation_id,
        invitee_identified_by: job.invitee.kind,
        nonFatal: true,
      },
    });
  }
}

/**
 * E-mails an invitation to its invitee once the response has been sent
 * (Next.js `after()`), on a database handle and a Redis connection of its
 * own. It never throws.
 *
 * After the response, because for an invitation made out to an e-mail
 * address the work differs with the address: an account that verified it
 * is looked up and e-mailed through the mail server, any other address
 * costs one query. Done before the response, the difference would tell
 * the inviter which addresses are registered, however uniform the response
 * body. Nothing about the account is looked up before the response for
 * the same reason.
 */
export function sendTeamInvitationEmailAfterResponse(job: TeamInvitationEmailJob): void {
  try {
    after(() => deliver(job));
  } catch {
    // Not inside a request (a script, a test): nothing to wait for.
    void deliver(job);
  }
}

export default sendTeamInvitationEmailAfterResponse;
