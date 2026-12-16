/**
 * The mail provider of an e-mail address, from a short fixed list, kept in
 * the log rollups in place of the address. Anything else is "other": a
 * custom domain (someone@their-own-name.ca) can identify a person, and so
 * can a small company's. Client-safe, no dependencies.
 */
export type EmailProvider = "gmail" | "outlook" | "yahoo" | "icloud" | "proton" | "other" | "none";

const PROVIDER_DOMAINS: Readonly<Record<Exclude<EmailProvider, "other" | "none">, readonly string[]>> = {
  gmail: ["gmail.com", "googlemail.com"],
  outlook: ["outlook.com", "hotmail.com", "live.com", "msn.com", "hotmail.ca", "live.ca", "outlook.fr", "hotmail.co.uk"],
  yahoo: ["yahoo.com", "yahoo.ca", "yahoo.co.uk", "ymail.com", "rocketmail.com"],
  icloud: ["icloud.com", "me.com", "mac.com"],
  proton: ["proton.me", "protonmail.com", "pm.me"],
};

const PROVIDER_BY_DOMAIN: ReadonlyMap<string, EmailProvider> = new Map(
  Object.entries(PROVIDER_DOMAINS).flatMap(([provider, domains]) =>
    domains.map((domain) => [domain, provider as EmailProvider] as const),
  ),
);

/** The provider of an address; `none` when there is no usable address. */
export function classifyEmailProvider(address: string | null | undefined): EmailProvider {
  if (typeof address !== "string") return "none";
  const at: number = address.lastIndexOf("@");
  if (at < 1 || at === address.length - 1) return "none";
  const domain: string = address.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
  return PROVIDER_BY_DOMAIN.get(domain) ?? "other";
}

export default classifyEmailProvider;
