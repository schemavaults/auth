import { describe, expect, spyOn, test } from "bun:test";
import loadJwksAccessPrivateKey from "./loadJwksAccessPrivateKey";
import { SigningKeyPairFactory } from "@schemavaults/jwt";

const DEBUG: boolean = true;

describe("loadJwksAccessPrivateKey", () => {
  test("can load crypto key from base64url-encoded environment variable", async () => {
    const [privateKey, _publicKey] = await new SigningKeyPairFactory().generate(
      "base64url",
    );
    void _publicKey;

    let errorThrown: boolean = false;
    try {
      const crypto_key = await loadJwksAccessPrivateKey({
        SCHEMAVAULTS_AUTH_JWKS_ACCESS_PRIVATE_KEY: privateKey,
        NODE_ENV: process.env.NODE_ENV,
      });
      if (!(crypto_key instanceof CryptoKey)) {
        throw new Error("Result is not an instance of crypto key!");
      }
    } catch (e: unknown) {
      if (DEBUG) {
        console.error(e);
      }
      errorThrown = true;
    }
    expect(errorThrown).toBeFalse();
  });

  test("can load crypto key from PEM-format environment variable", async () => {
    const [privateKey, _publicKey] = await new SigningKeyPairFactory().generate(
      "pem",
    );
    void _publicKey;

    let errorThrown: boolean = false;
    try {
      const crypto_key = await loadJwksAccessPrivateKey({
        SCHEMAVAULTS_AUTH_JWKS_ACCESS_PRIVATE_KEY: privateKey,
        NODE_ENV: process.env.NODE_ENV,
      });
      if (!(crypto_key instanceof CryptoKey)) {
        throw new Error("Result is not an instance of crypto key!");
      }
    } catch (e: unknown) {
      if (DEBUG) {
        console.error(e);
      }
      errorThrown = true;
    }
    expect(errorThrown).toBeFalse();
  });

  test("an error is thrown when not passing a random string instead of a real key", async () => {
    let errorThrown: boolean = false;
    try {
      const crypto_key = await loadJwksAccessPrivateKey({
        SCHEMAVAULTS_AUTH_JWKS_ACCESS_PRIVATE_KEY:
          "blahblahblahblahblahblahblahblah",
        NODE_ENV: process.env.NODE_ENV,
      });
      if (!(crypto_key instanceof CryptoKey)) {
        throw new Error("Result is not an instance of crypto key!");
      }
    } catch (e: unknown) {
      void e;
      errorThrown = true;
    }
    expect(errorThrown).toBeTrue();
  });

  describe("logging", () => {
    /** Everything `console` was given while `run` ran, as one string. */
    async function capturedConsoleOutput(run: () => Promise<unknown>): Promise<string> {
      const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
        spyOn(console, method).mockImplementation(() => {}),
      );
      try {
        await run();
        return spies
          .flatMap((spy) => spy.mock.calls.flat())
          .map((arg) => String(arg))
          .join("\n");
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    }

    test("never logs the private key unless debug is explicitly set, whatever NODE_ENV is", async () => {
      for (const format of ["base64url", "pem"] as const) {
        const [privateKey] = await new SigningKeyPairFactory().generate(format);
        // A line of the key body: present in the PEM whichever way it was encoded.
        const pem: string =
          format === "pem" ? privateKey : Buffer.from(privateKey, "base64url").toString("utf-8");
        const keyBodyLine: string = pem.split("\n")[1]!;
        for (const NODE_ENV of ["development", "test", "production", undefined]) {
          const output = await capturedConsoleOutput(() =>
            loadJwksAccessPrivateKey({
              SCHEMAVAULTS_AUTH_JWKS_ACCESS_PRIVATE_KEY: privateKey,
              ...(NODE_ENV === undefined ? {} : { NODE_ENV }),
            }),
          );
          expect(output).not.toContain(keyBodyLine);
          expect(output).not.toContain("PRIVATE KEY-----");
          for (const debug of [false, undefined]) {
            const withOption = await capturedConsoleOutput(() =>
              loadJwksAccessPrivateKey(
                { SCHEMAVAULTS_AUTH_JWKS_ACCESS_PRIVATE_KEY: privateKey, NODE_ENV },
                { debug },
              ),
            );
            expect(withOption).not.toContain(keyBodyLine);
          }
        }
      }
    });

    test("logs the decoded key when debug is explicitly set", async () => {
      const [privateKey] = await new SigningKeyPairFactory().generate("base64url");
      const output = await capturedConsoleOutput(() =>
        loadJwksAccessPrivateKey(
          { SCHEMAVAULTS_AUTH_JWKS_ACCESS_PRIVATE_KEY: privateKey },
          { debug: true },
        ),
      );
      expect(output).toContain("-----BEGIN PRIVATE KEY-----");
    });
  });
});
