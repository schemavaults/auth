import type { MfaProof } from "@schemavaults/auth-common";
import type { AccountDeletionOrganization } from "@/lib/account-deletion/policy";

/** The account page's call of `DELETE /api/me`. */

export interface AccountDeletionRequestBody {
  readonly email_confirmation: string;
  readonly password: string;
  readonly mfa_proof?: MfaProof;
}

export type AccountDeletionOutcome =
  | { readonly ok: true; readonly deleted_organization_ids: readonly string[] }
  | {
      readonly ok: false;
      readonly status: number;
      /** The server's machine readable code, when it sent one. */
      readonly error: string | null;
      readonly message: string;
      /** Organizations left without an owner (`sole_owner_of_shared_organizations`). */
      readonly organizations: readonly AccountDeletionOrganization[];
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readOrganizations(value: unknown): AccountDeletionOrganization[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): AccountDeletionOrganization[] =>
    isRecord(entry) && typeof entry.organization_id === "string" && typeof entry.name === "string"
      ? [{ organization_id: entry.organization_id, name: entry.name }]
      : [],
  );
}

/** Turns the endpoint's answer into an {@link AccountDeletionOutcome}. */
export function parseAccountDeletionResponse(status: number, body: unknown): AccountDeletionOutcome {
  const record: Record<string, unknown> = isRecord(body) ? body : {};
  if (status === 200 && record.success === true) {
    const data: Record<string, unknown> = isRecord(record.data) ? record.data : {};
    const ids: unknown = data.deleted_organization_ids;
    return {
      ok: true,
      deleted_organization_ids: Array.isArray(ids)
        ? ids.filter((id: unknown): id is string => typeof id === "string")
        : [],
    };
  }
  return {
    ok: false,
    status,
    error: typeof record.error === "string" ? record.error : null,
    message:
      typeof record.message === "string" && record.message.length > 0
        ? record.message
        : `Request failed with status ${status}`,
    organizations: readOrganizations(record.organizations),
  };
}

/**
 * Sends the deletion request with the browser's session cookie. The body
 * is labelled `application/json`: the endpoint refuses anything else.
 */
export async function requestAccountDeletion(
  body: AccountDeletionRequestBody,
): Promise<AccountDeletionOutcome> {
  const response = await fetch("/api/me", {
    method: "DELETE",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json: unknown = await response.json().catch(() => null);
  return parseAccountDeletionResponse(response.status, json);
}
