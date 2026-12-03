import { describe, expect, test } from "bun:test";
import {
  buildInitialApiServerDomains,
  emptyInitialApiServerDomains,
} from "./initial-api-server-domains";

describe("buildInitialApiServerDomains", () => {
  test("an empty section builds an empty list", () => {
    expect(buildInitialApiServerDomains(emptyInitialApiServerDomains("test"))).toEqual({
      ok: true,
      initial_domains: [],
    });
  });

  test("trims rows, skips blank ones, keeps paths and stamps the environment", () => {
    expect(
      buildInitialApiServerDomains({
        environment: "production",
        domains: ["  https://api.example.com ", "", "https://example.com/api"],
      }),
    ).toEqual({
      ok: true,
      initial_domains: [
        { domain: "https://api.example.com", environment: "production" },
        { domain: "https://example.com/api", environment: "production" },
      ],
    });
  });

  test("reports invalid and repeated rows at their index", () => {
    const result = buildInitialApiServerDomains({
      environment: "test",
      domains: [
        "api.example.com",
        "https://ok.example.com",
        "https://OK.example.com:443/",
        "https://ok.example.com/?q=1",
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toBeString();
    expect(result.errors[1]).toBeUndefined();
    expect(result.errors[2]).toBe("This domain is already listed");
    expect(result.errors[3]).toBeString();
  });
});
