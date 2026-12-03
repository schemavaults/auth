import { z } from "zod";
import { schemaVaultsAppEnvironmentSchema } from "./app-environments";
import {
  schemaVaultsApiServerDefinitionSchema,
  schemaVaultsApiServerDomainRefSchema,
} from "./api-server-definition";

/** Most domains an API server can be created with. */
export const MAX_INITIAL_API_SERVER_DOMAINS = 10 as const;

/** Longest domain (base URL) an API server domain registration stores. */
export const API_SERVER_DOMAIN_MAX_LENGTH = 255 as const;

/**
 * Whether `value` is an API server base URL: an http(s) URL without
 * credentials, query or fragment (`https://api.example.com`, optionally
 * with a port and a path such as `https://example.com/api`). RFC 8707
 * `resource` URLs are matched against it, exactly or, for API servers
 * using `prefix` matching, by the paths under it (see
 * `doesResourceUrlMatchApiServerDomain()`). Case and an explicit default
 * port are fine: see {@link canonicalApiServerDomain}.
 */
export function isApiServerBaseUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    // `new URL()` drops an empty "?" or "#": refuse those from the input.
    !value.includes("?") &&
    !value.includes("#")
  );
}

/**
 * The canonical form of an API server domain: its origin as browsers and
 * resource URLs spell it (lowercase scheme and host, default port dropped)
 * followed by its path without one trailing slash, so
 * `https://API.example.com:443/` becomes `https://api.example.com` and
 * `https://example.com/api/` becomes `https://example.com/api`. An
 * unparsable value is returned as given.
 */
export function canonicalApiServerDomain(domain: string): string {
  let url: URL;
  try {
    url = new URL(domain);
  } catch {
    return domain;
  }
  if (url.origin === "null") {
    return domain;
  }
  const path: string = url.pathname.endsWith("/")
    ? url.pathname.slice(0, -1)
    : url.pathname;
  return `${url.origin}${path}`;
}

/**
 * A domain (base URL) to register for a new API server, in one app
 * environment (the server issues its ref id). It starts unverified, like
 * every domain registration: see `ApiServerDomainVerification`.
 */
export const initialApiServerDomainSchema = z
  .object({
    domain: schemaVaultsApiServerDomainRefSchema.shape.domain
      .refine(
        isApiServerBaseUrl,
        "Domains must be an http(s) base URL such as https://api.example.com (a path is allowed; no query, fragment or credentials)",
      )
      .refine(
        (domain: string): boolean =>
          canonicalApiServerDomain(domain).length <=
          API_SERVER_DOMAIN_MAX_LENGTH,
        `Domains must be at most ${API_SERVER_DOMAIN_MAX_LENGTH} characters long`,
      ),
    environment: schemaVaultsAppEnvironmentSchema,
  })
  .strict();

export type InitialApiServerDomain = z.infer<
  typeof initialApiServerDomainSchema
>;

/**
 * Body of `POST /api/apis`: the API server definition plus, optionally,
 * the domains (base URLs) to register with it. The auth server writes the
 * API server row and its domains in one transaction, so an API server is
 * never left behind with only some of the domains it was created with.
 *
 * Every domain starts UNVERIFIED and has to be verified after the API
 * server is created (publish the DNS TXT record the creation response and
 * `GET /api/apis/{api_server_id}/domains` name, then call
 * `POST /api/apis/{api_server_id}/domains/{api_server_domain_ref_id}/verify`):
 * verified domains take precedence over other API servers' registrations
 * of the same domain, and once the auth server requires verified domains
 * unverified ones no longer resolve RFC 8707 `resource` URLs.
 */
export const schemaVaultsApiServerCreationRequestSchema =
  schemaVaultsApiServerDefinitionSchema
    .extend({
      initial_domains: z
        .array(initialApiServerDomainSchema)
        .max(MAX_INITIAL_API_SERVER_DOMAINS)
        .optional(),
    })
    .superRefine((request, ctx) => {
      const seen = new Set<string>();
      (request.initial_domains ?? []).forEach(
        ({ domain, environment }, index) => {
          const key = `${environment} ${canonicalApiServerDomain(domain)}`;
          if (seen.has(key)) {
            ctx.addIssue({
              code: "custom",
              message: "This domain is listed twice for the same environment",
              path: ["initial_domains", index],
            });
          }
          seen.add(key);
        },
      );
    });

export type SchemaVaultsApiServerCreationRequest = z.infer<
  typeof schemaVaultsApiServerCreationRequestSchema
>;
