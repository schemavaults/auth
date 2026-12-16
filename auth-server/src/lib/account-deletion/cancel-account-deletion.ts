import "server-only";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import {
  deleteAccountDeletionRequest,
  deleteAccountDeletionRequestByTokenHash,
} from "@/lib/auth-db/account-deletion-requests";
import recordAuditEvent from "@/lib/audit-log/record-audit-event";
import { hashAccountDeletionCancelToken } from "./cancel-token";

/**
 * Cancels the signed-in account's pending deletion and records
 * `user.account_deletion_cancelled` (`via: "session"`). Returns false when
 * none was pending. Throws on database failures.
 */
export async function cancelAccountDeletion({
  db,
  user,
  request,
}: {
  db: Kysely<AuthDatabase>;
  user: { uid: string; email: string };
  request: { readonly headers: Headers };
}): Promise<boolean> {
  const cancelled = await deleteAccountDeletionRequest(db, user.uid);
  if (!cancelled) return false;
  await recordAuditEvent(db, {
    event_type: "user.account_deletion_cancelled",
    actor: { uid: user.uid, email: user.email },
    subject: { uid: user.uid, email: user.email },
    request,
    details: { request_id: cancelled.request_id, via: "session" },
  });
  return true;
}

/**
 * Cancels the pending deletion the e-mailed token belongs to and records
 * `user.account_deletion_cancelled` (`via: "email_link"`; whoever holds the
 * link, nobody is signed in). Returns false for every token that matches no
 * pending request. Throws on database failures.
 */
export async function cancelAccountDeletionWithToken({
  db,
  token,
  request,
}: {
  db: Kysely<AuthDatabase>;
  token: string;
  request: { readonly headers: Headers };
}): Promise<boolean> {
  const cancelled = await deleteAccountDeletionRequestByTokenHash(db, await hashAccountDeletionCancelToken(token));
  if (!cancelled) return false;
  await recordAuditEvent(db, {
    event_type: "user.account_deletion_cancelled",
    subject: { uid: cancelled.uid },
    request,
    details: { request_id: cancelled.request_id, via: "email_link" },
  });
  return true;
}
