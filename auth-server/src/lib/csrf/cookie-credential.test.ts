import { describe, expect, test } from "bun:test";
import { evaluateCookieCredential } from "./cookie-credential";

const AUTH_HOST = "auth.example.com";
const AUTH_ORIGIN = `https://${AUTH_HOST}`;
const SIBLING_ORIGIN = "https://evil.example.com";

function request(method: string, init: Record<string, string>) {
  return { method, headers: new Headers({ host: AUTH_HOST, ...init }) };
}

describe("evaluateCookieCredential", () => {
  test.each([["GET"], ["HEAD"], ["OPTIONS"], ["get"]])(
    "uses the cookie on a %s request from any origin (safe methods must not change state)",
    (method) => {
      expect(
        evaluateCookieCredential(
          request(method, { origin: SIBLING_ORIGIN, "sec-fetch-site": "same-site" }),
        ),
      ).toBe("use");
    },
  );

  test.each([["POST"], ["PUT"], ["PATCH"], ["DELETE"]])(
    "uses the cookie on a %s from the auth server's own pages",
    (method) => {
      expect(
        evaluateCookieCredential(
          request(method, { origin: AUTH_ORIGIN, "sec-fetch-site": "same-origin" }),
        ),
      ).toBe("use");
    },
  );

  test("uses the cookie on a non-browser request (neither Origin nor Sec-Fetch-Site)", () => {
    expect(evaluateCookieCredential(request("POST", {}))).toBe("use");
  });

  test("uses the cookie when the configured auth server URL names the origin", () => {
    expect(
      evaluateCookieCredential(
        { method: "POST", headers: new Headers({ host: "auth-server:3000", origin: AUTH_ORIGIN }) },
        { authServerUrl: AUTH_ORIGIN },
      ),
    ).toBe("use");
  });

  test.each([
    ["a sibling subdomain", { origin: SIBLING_ORIGIN, "sec-fetch-site": "same-site" }],
    ["a sibling subdomain (Origin only)", { origin: SIBLING_ORIGIN }],
    ["another site", { origin: "https://attacker.example" }],
    ["the opaque origin", { origin: "null" }],
    ["fetch metadata alone", { "sec-fetch-site": "cross-site" }],
  ])("refuses the cookie on a POST from %s", (_label, headers) => {
    expect(evaluateCookieCredential(request("POST", headers))).toBe("refuse");
  });

  test.each([["PUT"], ["PATCH"], ["DELETE"], ["post"]])(
    "refuses the cookie on a cross-site %s",
    (method) => {
      expect(evaluateCookieCredential(request(method, { origin: SIBLING_ORIGIN }))).toBe("refuse");
    },
  );

  test("ignores the cookie on a cross-site request that carries an Authorization header", () => {
    expect(
      evaluateCookieCredential(
        request("POST", { origin: SIBLING_ORIGIN, authorization: "Bearer token" }),
      ),
    ).toBe("ignore");
  });
});
