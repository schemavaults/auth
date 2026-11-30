import { describe, expect, test } from "bun:test";
import { evaluateCredentialPost, isOwnOrigin, mediaTypeOf } from "./cross-site-credential-post";

const AUTH_HOST = "auth.example.com";
const AUTH_ORIGIN = `https://${AUTH_HOST}`;

function headers(init: Record<string, string>): Headers {
  return new Headers(init);
}

/** What the auth server's own login page sends (same-origin fetch, JSON body). */
const SAME_ORIGIN_FETCH: Record<string, string> = {
  host: AUTH_HOST,
  origin: AUTH_ORIGIN,
  "content-type": "application/json",
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
};

describe("mediaTypeOf", () => {
  test("strips parameters and lower-cases", () => {
    expect(mediaTypeOf(headers({ "content-type": "Application/JSON; charset=utf-8" }))).toBe(
      "application/json",
    );
  });

  test("is null without a Content-Type", () => {
    expect(mediaTypeOf(headers({}))).toBeNull();
    expect(mediaTypeOf(headers({ "content-type": " ;charset=utf-8" }))).toBeNull();
  });
});

describe("evaluateCredentialPost", () => {
  test("accepts the auth server's own same-origin JSON fetch", () => {
    expect(evaluateCredentialPost(headers(SAME_ORIGIN_FETCH))).toEqual({ allowed: true });
  });

  test("accepts a JSON body with a charset parameter", () => {
    const verdict = evaluateCredentialPost(
      headers({ ...SAME_ORIGIN_FETCH, "content-type": "application/json;charset=UTF-8" }),
    );
    expect(verdict.allowed).toBe(true);
  });

  test("accepts non-browser callers that send neither Origin nor Sec-Fetch-Site", () => {
    expect(
      evaluateCredentialPost(headers({ host: AUTH_HOST, "content-type": "application/json" })),
    ).toEqual({ allowed: true });
  });

  test("accepts a user-initiated request (Sec-Fetch-Site: none)", () => {
    const verdict = evaluateCredentialPost(
      headers({ ...SAME_ORIGIN_FETCH, "sec-fetch-site": "none" }),
    );
    expect(verdict.allowed).toBe(true);
  });

  test.each([
    ["text/plain;charset=UTF-8"],
    ["application/x-www-form-urlencoded"],
    ["multipart/form-data; boundary=----x"],
    ["application/jsonp"],
  ])("refuses a %s body with 415 (what a cross-site form can send)", (contentType) => {
    const verdict = evaluateCredentialPost(
      headers({ ...SAME_ORIGIN_FETCH, "content-type": contentType }),
    );
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) {
      expect(verdict.status).toBe(415);
      expect(verdict.reason).toBe("unsupported_media_type");
    }
  });

  test("refuses a body without a Content-Type with 415 (a no-cors fetch of an untyped Blob)", () => {
    const { "content-type": _omitted, ...rest } = SAME_ORIGIN_FETCH;
    void _omitted;
    const verdict = evaluateCredentialPost(headers(rest));
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.status).toBe(415);
  });

  test.each([["cross-site"], ["same-site"], ["Cross-Site"]])(
    "refuses Sec-Fetch-Site: %s with 403",
    (site) => {
      const verdict = evaluateCredentialPost(
        headers({ ...SAME_ORIGIN_FETCH, "sec-fetch-site": site }),
      );
      expect(verdict.allowed).toBe(false);
      if (!verdict.allowed) {
        expect(verdict.status).toBe(403);
        expect(verdict.reason).toBe("cross_site_request");
      }
    },
  );

  test.each([
    ["another site", "https://attacker.example"],
    ["a sibling subdomain", "https://app.example.com"],
    ["a suffix-squatting host", "https://auth.example.com.attacker.example"],
    ["another port", `${AUTH_ORIGIN}:8443`],
    ["the opaque origin", "null"],
    ["a non-http scheme", `chrome-extension://${AUTH_HOST}`],
    ["garbage", "not an origin"],
  ])("refuses an Origin of %s with 403, even without Sec-Fetch-Site", (_label, origin) => {
    const { "sec-fetch-site": _site, ...rest } = SAME_ORIGIN_FETCH;
    void _site;
    const verdict = evaluateCredentialPost(headers({ ...rest, origin }));
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.status).toBe(403);
  });

  test("checks the media type before the origin", () => {
    const verdict = evaluateCredentialPost(
      headers({ host: AUTH_HOST, origin: "https://attacker.example", "content-type": "text/plain" }),
    );
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.status).toBe(415);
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
