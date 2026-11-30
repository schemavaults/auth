import { describe, it, expect } from "bun:test";
import { canonicalizeJwtClaims, computeJwtClaimsDigest } from "./claims-digest";

describe("canonicalizeJwtClaims", () => {
  it("sorts the members of every object, nested ones too", () => {
    expect(
      canonicalizeJwtClaims({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: "x" } }),
    ).toBe('{"a":{"c":"x","d":[3,{"x":2,"y":1}]},"b":1}');
  });

  it("serializes claims as the token carries them", () => {
    // JSON.stringify (what jose encrypts) leaves `undefined` members out.
    expect(canonicalizeJwtClaims({ a: undefined, b: "é\"\n" })).toBe('{"b":"é\\"\\n"}');
  });
});

describe("computeJwtClaimsDigest", () => {
  const claims = {
    uid: "3f1d0c52-8f5e-4e0c-9e57-8a3f7e7b2d10",
    app: "example-app",
    scope: "openid notes:read",
    iat: 1_764_460_800,
    act: { sub: "0b5c8e3a-3c2f-4b5f-9e44-6d2f3a1b7c90", client_id: "agent-app" },
  };

  it("is a base64url SHA-256 digest", async () => {
    expect(await computeJwtClaimsDigest(claims)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("does not depend on the order in which the claims were assembled", async () => {
    const reordered = {
      act: { client_id: "agent-app", sub: claims.act.sub },
      iat: claims.iat,
      scope: claims.scope,
      app: claims.app,
      uid: claims.uid,
    };
    expect(await computeJwtClaimsDigest(reordered)).toBe(await computeJwtClaimsDigest(claims));
  });

  it("changes with any claim", async () => {
    const digest = await computeJwtClaimsDigest(claims);
    for (const changed of [
      { ...claims, app: "another-app" },
      { ...claims, iat: claims.iat + 1 },
      { ...claims, act: { sub: claims.act.sub } },
      { ...claims, extra: false },
      { uid: claims.uid, app: claims.app, scope: claims.scope, iat: claims.iat },
    ]) {
      expect(await computeJwtClaimsDigest(changed)).not.toBe(digest);
    }
  });

  it("refuses claims that include the signature itself", async () => {
    expect(computeJwtClaimsDigest({ ...claims, sig: "x" })).rejects.toThrow(TypeError);
  });
});
