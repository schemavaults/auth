import {
  inviteCodeRecordSchema,
  type InviteCode,
  type InviteCodeRecord,
} from "@schemavaults/auth-common";

/** The `data` of a successful `DELETE /api/admin/invite-codes/{invite_code}`. */
export interface InviteCodeRevocation {
  /** The code with its revocation. */
  invite_code: InviteCodeRecord;
  /** True when the code had been revoked before: nothing changed. */
  already_revoked: boolean;
  /** Accounts that registered with the code; revoking it does not affect them. */
  usage_count: number;
}

export type RevokeInviteCodeFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

/** The auth server's endpoint that revokes `invite_code`. */
export function revokeInviteCodeEndpoint(invite_code: InviteCode): string {
  return `/api/admin/invite-codes/${encodeURIComponent(invite_code)}`;
}

function readMessage(body: unknown): string | undefined {
  return typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
    ? body.message
    : undefined;
}

/**
 * Revokes an invite code with the administrator session of the auth server
 * the page is served from (a relative URL, like the rest of the invite code
 * components). Throws with the server's message when it refuses.
 */
export async function sendRevokeInviteCodeRequest(
  invite_code: InviteCode,
  fetchImpl: RevokeInviteCodeFetch = (input, init) => fetch(input, init),
): Promise<InviteCodeRevocation> {
  const response: Response = await fetchImpl(
    revokeInviteCodeEndpoint(invite_code),
    { method: "DELETE", credentials: "include" },
  );

  let body: unknown = undefined;
  try {
    body = await response.json();
  } catch {
    // Not JSON: reported below by status.
  }

  if (!response.ok) {
    throw new Error(
      readMessage(body) ??
        `Failed to revoke the invite code (response status ${response.status})`,
    );
  }

  const data: unknown =
    typeof body === "object" && body !== null && "data" in body
      ? body.data
      : undefined;
  if (typeof data !== "object" || data === null) {
    throw new Error("The revocation response carries no data!");
  }
  const { invite_code: record, already_revoked, usage_count } = data as Record<
    string,
    unknown
  >;
  const parsedRecord = inviteCodeRecordSchema.safeParse(record);
  if (
    !parsedRecord.success ||
    typeof already_revoked !== "boolean" ||
    typeof usage_count !== "number"
  ) {
    throw new Error("Failed to parse the revocation response!");
  }

  return { invite_code: parsedRecord.data, already_revoked, usage_count };
}

/** Toast copy confirming a revocation. */
export function describeInviteCodeRevocation({
  invite_code,
  already_revoked,
  usage_count,
}: InviteCodeRevocation): { title: string; description: string } {
  const code: string = invite_code.invite_code;
  if (already_revoked) {
    return {
      title: "Invite code already revoked",
      description: `'${code}' had already been revoked; nothing changed.`,
    };
  }

  const usages: string =
    usage_count === 0
      ? "No account was registered with it."
      : usage_count === 1
        ? "The 1 account registered with it is not affected and still counts as a use."
        : `The ${usage_count} accounts registered with it are not affected and still count as uses.`;
  return {
    title: "Invite code revoked",
    description: `'${code}' can no longer be used to register. ${usages}`,
  };
}
