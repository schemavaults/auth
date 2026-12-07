import { describe, expect, test } from "bun:test";
import { evaluateRequestOrigin, isOwnOrigin } from "./request-origin";

const AUTH_HOST = "auth.example.com";
const AUTH_ORIGIN = `https://${AUTH_HOST}`;

function headers(init: Record<string, string>): Headers {
  return new Headers(init);
}

describe("evaluateRequestOrigin", () => {
  test("accepts the auth server's own same-origin fetch", () => {
    expect(
      evaluateRequestOrigin(
        headers({ host: AUTH_HOST, origin: AUTH_ORIGIN, "sec-fetch-site": "same-origin" }),
      ),
    ).toEqual({ allowed: true });
  });

  test("accepts non-browser callers that send neither Origin nor Sec-Fetch-Site", () => {
    expect(evaluateRequestOrigin(headers({ host: AUTH_HOST }))).toEqual({ allowed: true });
  });

  test("accepts a user-initiated request (Sec-Fetch-Site: none)", () => {
    expect(evaluateRequestOrigin(headers({ host: AUTH_HOST, "sec-fetch-site": "none" }))).toEqual(
      { allowed: true },
    );
  });

  test("ignores the body's media type (bodyless and text/plain requests are judged by origin)", () => {
    expect(
      evaluateRequestOrigin(
        headers({ host: AUTH_HOST, origin: AUTH_ORIGIN, "content-type": "text/plain" }),
      ),
    ).toEqual({ allowed: true });
  });

  test("accepts the configured auth server URL when the proxy rewrites Host", () => {
    expect(
      evaluateRequestOrigin(headers({ host: "auth-server:3000", origin: AUTH_ORIGIN }), {
        authServerUrl: AUTH_ORIGIN,
      }),
    ).toEqual({ allowed: true });
  });

  test.each([["cross-site"], ["same-site"], [" Same-Site "]])(
    "refuses Sec-Fetch-Site: %s, even with the auth server's own Origin",
    (site) => {
      expect(
        evaluateRequestOrigin(
          headers({ host: AUTH_HOST, origin: AUTH_ORIGIN, "sec-fetch-site": site }),
        ),
      ).toEqual({ allowed: false, reason: "cross_site_request" });
    },
  );

  test.each([
    ["another site", "https://attacker.example"],
    ["a sibling subdomain", "https://evil.example.com"],
    ["the parent domain", "https://example.com"],
    ["a suffix-squatting host", "https://auth.example.com.attacker.example"],
    ["the opaque origin", "null"],
  ])("refuses an Origin of %s, even without Sec-Fetch-Site", (_label, origin) => {
    expect(evaluateRequestOrigin(headers({ host: AUTH_HOST, origin }))).toEqual({
      allowed: false,
      reason: "cross_site_request",
    });
  });
});

describe("isOwnOrigin", () => {
  test("matches the Host header, ignoring the default port", () => {
    expect(isOwnOrigin(AUTH_ORIGIN, headers({ host: AUTH_HOST }), null)).toBe(true);
    expect(isOwnOrigin(AUTH_ORIGIN, headers({ host: `${AUTH_HOST}:443` }), null)).toBe(true);
    expect(isOwnOrigin(AUTH_ORIGIN, headers({ host: "AUTH.example.com" }), null)).toBe(true);
  });

  test("matches a non-default port only when the Host header carries it", () => {
    expect(
      isOwnOrigin("http://localhost:6767", headers({ host: "localhost:6767" }), null),
    ).toBe(true);
    expect(isOwnOrigin("http://localhost:6767", headers({ host: "localhost" }), null)).toBe(false);
    expect(isOwnOrigin("http://localhost:3000", headers({ host: "localhost:6767" }), null)).toBe(
      false,
    );
  });

  test("matches IPv6 literals", () => {
    expect(isOwnOrigin("http://[::1]:6767", headers({ host: "[::1]:6767" }), null)).toBe(true);
  });

  test("matches the first X-Forwarded-Host behind a reverse proxy", () => {
    expect(
      isOwnOrigin(
        AUTH_ORIGIN,
        headers({ host: "auth-server:3000", "x-forwarded-host": `${AUTH_HOST}, internal` }),
        null,
      ),
    ).toBe(true);
  });

  test("matches the configured auth server URL when the proxy rewrites Host", () => {
    expect(isOwnOrigin(AUTH_ORIGIN, headers({ host: "auth-server:3000" }), `${AUTH_ORIGIN}/`)).toBe(
      true,
    );
    expect(
      isOwnOrigin(`http://${AUTH_HOST}`, headers({ host: "auth-server:3000" }), AUTH_ORIGIN),
    ).toBe(false);
  });

  test("refuses everything when no host is known", () => {
    expect(isOwnOrigin(AUTH_ORIGIN, headers({}), null)).toBe(false);
    expect(isOwnOrigin(AUTH_ORIGIN, headers({ host: "  " }), "not a url")).toBe(false);
  });
});
