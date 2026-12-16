import { ErrorResponse, sessionErrorResponses } from "@/lib/api/schemas";

export const ROUTE = "/api/me/account-deletion";

/** The 401 of every operation here, and the 403 of POST / DELETE (delegated callers are refused). */
export const accountDeletionSessionErrorResponses = {
  401: sessionErrorResponses[401],
  403: {
    description: `${sessionErrorResponses[403].description}, or the caller is an agent acting for the user with a delegated (RFC 8693) token (\`error: delegated_caller_refused\`)`,
    schema: ErrorResponse,
  },
} as const;
