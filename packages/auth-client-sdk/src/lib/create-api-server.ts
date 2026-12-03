import type { ISchemaVaultsAuthClientAdapter } from "@/types/ISchemaVaultsAuthClientAdapter";
import {
  apiServerDomainVerificationSchema,
  schemaVaultsApiServerCreationRequestSchema,
  schemaVaultsApiServerDomainRefSchema,
  type ApiServerDomainVerification,
  type ApiServerId,
  type SchemaVaultsApiServerCreationRequest,
  type SchemaVaultsApiServerDomainRef,
} from "@schemavaults/app-definitions";
import { z } from "zod";

export interface ICreateApiServerOpts {
  adapter: ISchemaVaultsAuthClientAdapter;
  auth_server_uri: string;
  /**
   * The API server definition, optionally with the `initial_domains` the
   * auth server registers in the same transaction as the API server.
   */
  api_server_definition: SchemaVaultsApiServerCreationRequest;
}

/** What the auth server registered for a new API server. */
export interface CreatedApiServer {
  api_server_id: ApiServerId;
  /**
   * The domains registered from `initial_domains`, as the auth server
   * stored them (canonical form) and in the order requested. Empty when
   * none were requested (or the auth server predates initial domains).
   */
  domains: SchemaVaultsApiServerDomainRef[];
  /**
   * The verification state of each domain in `domains` (index-aligned).
   * Every domain starts UNVERIFIED: publish its `dns_txt_record`, then call
   * `verifyApiServerDomain()`.
   */
  domain_verifications: ApiServerDomainVerification[];
}

const createApiServerResponseSchema = z
  .object({
    success: z.literal(true),
    resource_id: z.string().optional(),
    // Absent from auth servers that predate initial domains.
    domains: z.array(schemaVaultsApiServerDomainRefSchema).optional(),
    domain_verifications: z.array(apiServerDomainVerificationSchema).optional(),
  })
  .loose();

function messageOf(body: unknown): string | undefined {
  if (
    typeof body === "object" &&
    body !== null &&
    typeof (body as { message?: unknown }).message === "string" &&
    (body as { message: string }).message.length > 0
  ) {
    return (body as { message: string }).message;
  }
  return undefined;
}

export async function createApiServer({
  adapter,
  auth_server_uri,
  api_server_definition,
}: ICreateApiServerOpts): Promise<CreatedApiServer> {
  await schemaVaultsApiServerCreationRequestSchema.parseAsync(
    api_server_definition,
  );

  const response = await adapter.fetch(`${auth_server_uri}/api/apis`, {
    method: "POST",
    body: JSON.stringify(api_server_definition),
    credentials: "include",
  });

  if (!response.ok) {
    // Surface the server's explanation (e.g. which id or domain a 400 / 409
    // is about) rather than only the status code.
    const body: unknown = await response.json().catch(() => null);
    throw new Error(
      messageOf(body) ?? `Failed to create API server: ${response.status}`,
    );
  }

  const body: unknown = await response.json();
  const parsed = createApiServerResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error("API server creation response indicated failure", {
      cause: parsed.error,
    });
  }

  return {
    api_server_id: api_server_definition.api_server_id,
    domains: parsed.data.domains ?? [],
    domain_verifications: parsed.data.domain_verifications ?? [],
  };
}

export default createApiServer;
