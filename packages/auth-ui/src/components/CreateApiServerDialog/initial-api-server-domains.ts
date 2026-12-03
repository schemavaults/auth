import {
  canonicalApiServerDomain,
  initialApiServerDomainSchema,
  type InitialApiServerDomain,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";

/**
 * What the create API server form's "Domains" section holds: the raw
 * input rows (blank rows are ignored) and the one environment they are
 * registered for.
 */
export interface InitialApiServerDomainsValue {
  environment: SchemaVaultsAppEnvironment;
  domains: readonly string[];
}

/** Per-row error messages, index-aligned with the value's rows. */
export type InitialApiServerDomainsErrors = readonly (string | undefined)[];

export type BuildInitialApiServerDomainsResult =
  | { ok: true; initial_domains: InitialApiServerDomain[] }
  | { ok: false; errors: InitialApiServerDomainsErrors };

export function emptyInitialApiServerDomains(
  environment: SchemaVaultsAppEnvironment,
): InitialApiServerDomainsValue {
  return { environment, domains: [""] };
}

/**
 * Validate the rows with the same schema `POST /api/apis` applies and,
 * when all are valid, return the request's `initial_domains`. Blank rows
 * are skipped; a value repeated in canonical form (`https://API.example.com/`
 * and `https://api.example.com`) is an error on its second occurrence.
 */
export function buildInitialApiServerDomains(
  value: InitialApiServerDomainsValue,
): BuildInitialApiServerDomainsResult {
  const { environment } = value;
  const initial_domains: InitialApiServerDomain[] = [];
  const seen = new Set<string>();
  let failed = false;

  const errors = value.domains.map((raw): string | undefined => {
    const domain = raw.trim();
    if (domain.length === 0) return undefined;
    const parsed = initialApiServerDomainSchema.safeParse({
      domain,
      environment,
    });
    if (!parsed.success) {
      failed = true;
      return parsed.error.issues[0]?.message ?? "Invalid domain";
    }
    const canonical: string = canonicalApiServerDomain(domain);
    if (seen.has(canonical)) {
      failed = true;
      return "This domain is already listed";
    }
    seen.add(canonical);
    initial_domains.push(parsed.data);
    return undefined;
  });

  if (failed) {
    return { ok: false, errors };
  }
  return { ok: true, initial_domains };
}
