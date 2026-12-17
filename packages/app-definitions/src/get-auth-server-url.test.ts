import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getAuthServerUrl } from "./get-auth-server-url";

const ENV_KEY = "SCHEMAVAULTS_AUTH_SERVER_URL";

describe("getAuthServerUrl", () => {
  let savedEnvValue: string | undefined;

  beforeEach(() => {
    savedEnvValue = process.env[ENV_KEY];
    delete process.env[ENV_KEY];
  });

  afterEach(() => {
    if (typeof savedEnvValue === "string") {
      process.env[ENV_KEY] = savedEnvValue;
    } else {
      delete process.env[ENV_KEY];
    }
  });

  test("defaults to the production auth server in production", () => {
    expect(getAuthServerUrl("production")).toBe(
      "https://auth.schemavaults.com",
    );
  });

  test("defaults to the staging auth server on schemavaults.com in staging", () => {
    expect(getAuthServerUrl("staging")).toBe(
      "https://auth-staging.schemavaults.com",
    );
  });

  test("prefers SCHEMAVAULTS_AUTH_SERVER_URL over the default", () => {
    process.env[ENV_KEY] = "https://auth-staging.example.test";
    expect(getAuthServerUrl("staging")).toBe(
      "https://auth-staging.example.test",
    );
  });

  test("refuses a non-HTTPS auth server URL in staging", () => {
    process.env[ENV_KEY] = "http://auth-staging.example.test";
    expect(() => getAuthServerUrl("staging")).toThrow(TypeError);
  });
});
