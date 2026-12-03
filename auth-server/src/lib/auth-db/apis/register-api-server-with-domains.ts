import "server-only";
import { randomUUID } from "node:crypto";
import {
  canonicalApiServerDomain,
  type ApiServerDomainVerification,
  type InitialApiServerDomain,
  type SchemaVaultsApiServerDomainRef,
} from "@schemavaults/app-definitions";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import { listApiServerDomainVerifications } from "@/lib/api-server-domain-verification/list-api-server-domain-verifications";
import { registerApiServer, type RegisterApiServerOptions } from "./register-api-server";
import { addApiServerDomain } from "./add-api-server-domain";

export interface RegisterApiServerWithDomainsOptions {
  /** The API server row to insert (see `registerApiServer()`). */
  api_server: RegisterApiServerOptions;
  /** Domains (base URLs) to register with the API server. */
  initial_domains?: readonly InitialApiServerDomain[];
  /** Injectable for tests. */
  now?: () => number;
}

export interface RegisteredApiServerDomains {
  /** The registered domains, in the order they were requested. */
  domains: SchemaVaultsApiServerDomainRef[];
  /**
   * Their verification state, index-aligned with `domains`: every one is
   * pending, with the DNS TXT record that verifies it.
   */
  domain_verifications: ApiServerDomainVerification[];
}

/**
 * @description Creates an API server together with the domains it was
 * requested with, in one transaction: if any of them is refused (a
 * duplicate, the API server id already taken, a failed insert) nothing is
 * written. Domains are stored in their canonical form
 * (`canonicalApiServerDomain()`: lowercase origin, path without a trailing
 * slash), the form RFC 8707 resource URLs are matched against. Like every
 * domain registration they start UNVERIFIED, each with its own
 * verification token (see `addApiServerDomain()`); their verification
 * state is read back in the same transaction.
 * @throws ConflictError when the API server id is taken or reserved, or a
 * domain is a duplicate
 */
export async function registerApiServerWithDomains(
  db: Kysely<AuthDatabase>,
  {
    api_server,
    initial_domains = [],
    now = Date.now,
  }: RegisterApiServerWithDomainsOptions,
): Promise<RegisteredApiServerDomains> {
  const created_at: number = now();
  const domains: SchemaVaultsApiServerDomainRef[] = initial_domains.map(
    ({ domain, environment }): SchemaVaultsApiServerDomainRef => ({
      api_server_domain_ref_id: randomUUID(),
      api_server_id: api_server.api_server_id,
      domain: canonicalApiServerDomain(domain),
      environment,
      created_at,
      hardcoded: false,
    }),
  );

  return await db.transaction().execute(async (trx): Promise<RegisteredApiServerDomains> => {
    await registerApiServer(trx, api_server);

    for (const domain of domains) {
      await addApiServerDomain(trx, api_server.api_server_id, domain);
    }

    if (domains.length === 0) {
      return { domains, domain_verifications: [] };
    }

    const verificationsByRefId = new Map<string, ApiServerDomainVerification>(
      (await listApiServerDomainVerifications(trx, api_server.api_server_id)).map(
        (v): [string, ApiServerDomainVerification] => [v.api_server_domain_ref_id, v],
      ),
    );
    const domain_verifications: ApiServerDomainVerification[] = domains.map((domain) => {
      const verification = verificationsByRefId.get(domain.api_server_domain_ref_id);
      if (!verification) {
        throw new Error("A new API server domain was not found after it was added");
      }
      return verification;
    });
    return { domains, domain_verifications };
  });
}

export default registerApiServerWithDomains;
