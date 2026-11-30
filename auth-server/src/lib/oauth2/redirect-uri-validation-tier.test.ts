import { describe, expect, test } from "bun:test";
import { resolveRedirectUriValidationTier } from "./redirect-uri-validation-tier";

describe("resolveRedirectUriValidationTier", () => {
  test("registered callback URLs mean an exact match for registered apps", () => {
    for (const confidential of [false, true]) {
      expect(
        resolveRedirectUriValidationTier({
          has_callback_urls: true,
          hardcoded: false,
          confidential,
        }),
      ).toBe("exact_callback_urls");
    }
  });

  test("a public client without callback URLs is refused (no origin fallback)", () => {
    expect(
      resolveRedirectUriValidationTier({
        has_callback_urls: false,
        hardcoded: false,
        confidential: false,
      }),
    ).toBe("refuse");
  });

  test("a confidential client without callback URLs falls back to its origins", () => {
    expect(
      resolveRedirectUriValidationTier({
        has_callback_urls: false,
        hardcoded: false,
        confidential: true,
      }),
    ).toBe("registered_origins");
  });

  test("hardcoded apps (the auth server's own app) accept no redirect_uri at all", () => {
    for (const has_callback_urls of [false, true]) {
      for (const confidential of [false, true]) {
        expect(
          resolveRedirectUriValidationTier({
            has_callback_urls,
            hardcoded: true,
            confidential,
          }),
        ).toBe("refuse");
      }
    }
  });
});
