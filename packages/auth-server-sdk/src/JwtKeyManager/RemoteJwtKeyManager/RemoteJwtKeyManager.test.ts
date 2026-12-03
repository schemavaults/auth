import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { SigningKeyPairFactory } from "@schemavaults/jwt";
import { JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME } from "@/env/loadJwksAccessPrivateKey";
import { JwtKeyManagerMisconfigurationError } from "@/JwtKeyManager/JwtKeyManagerMisconfigurationError";
import { RemoteJwtKeyManager } from "./RemoteJwtKeyManager";
import { isJwksDownloadRefusal } from "./loadRemoteJwks";

const AUTH_SERVER_URL = "https://auth.example.com";

/** Unique per-test API server ids keep the static JWKS cache from leaking between tests. */
let testCounter = 0;
function uniqueApiServerId(): string {
  testCounter++;
  return `remote-jwks-test-api-${testCounter}`;
}

const originalFetch = globalThis.fetch;
const originalPrivateKey = process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME];
let fetchCalls = 0;

function answerJwksRequestsWith(response: () => Response): void {
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return response();
  }) as unknown as typeof fetch;
}

async function loadJwksError(api_server_id: string): Promise<unknown> {
  try {
    await new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL }).loadJwks(api_server_id);
  } catch (e: unknown) {
    return e;
  }
  throw new Error("Expected loadJwks to throw");
}

beforeEach(async () => {
  const [private_key] = await new SigningKeyPairFactory().generate("base64url");
  process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] = private_key;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setSystemTime();
  if (originalPrivateKey === undefined) {
    delete process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME];
  } else {
    process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] = originalPrivateKey;
  }
});

describe("RemoteJwtKeyManager", () => {
  test("loads the JWKS the auth server sends", async () => {
    answerJwksRequestsWith(() => Response.json({ keys: [] }));
    const jwks = await new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL }).loadJwks(
      uniqueApiServerId(),
    );
    expect(jwks).toEqual({ keys: [] });
    expect(fetchCalls).toBe(1);
  });

  test("reports a refused JWKS download as a misconfiguration, with the status and the auth server's answer", async () => {
    for (const status of [400, 401, 403, 404]) {
      answerJwksRequestsWith(
        () => new Response(JSON.stringify({ error: "assertion not accepted" }), { status }),
      );
      const api_server_id = uniqueApiServerId();
      const e = await loadJwksError(api_server_id);
      expect(e).toBeInstanceOf(JwtKeyManagerMisconfigurationError);
      const error = e as JwtKeyManagerMisconfigurationError;
      expect(error.reason).toBe("jwks_download_refused");
      expect(error.status).toBe(status);
      expect(error.message).toContain(api_server_id);
      expect(error.message).toContain("assertion not accepted");
      expect(error.message).toContain(JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME);
    }
  });

  test("keeps outages and rate limits apart from misconfigurations", async () => {
    for (const status of [408, 429, 500, 503]) {
      answerJwksRequestsWith(() => new Response("unavailable", { status }));
      const e = await loadJwksError(uniqueApiServerId());
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(JwtKeyManagerMisconfigurationError);
    }
  });

  test("reports an unusable JWKS access private key as a misconfiguration without calling the auth server", async () => {
    answerJwksRequestsWith(() => Response.json({ keys: [] }));
    for (const value of ["definitely not a private key!", undefined]) {
      if (value === undefined) {
        delete process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME];
      } else {
        process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] = value;
      }
      const e = await loadJwksError(uniqueApiServerId());
      expect(e).toBeInstanceOf(JwtKeyManagerMisconfigurationError);
      const error = e as JwtKeyManagerMisconfigurationError;
      expect(error.reason).toBe("jwks_access_private_key_unusable");
      expect(error.message).toContain(JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME);
      expect(error.cause).toBeInstanceOf(Error);
    }
    expect(fetchCalls).toBe(0);
  });
});

describe("RemoteJwtKeyManager caching and refreshing", () => {
  const MIN_INTERVAL_MS = 30 * 1000;
  let now = 0;
  function advance(ms: number): void {
    now += ms;
    setSystemTime(new Date(now));
  }

  /** Serves `{ keys: [{ kid: "v<version>" }] }`, the version bumped by each test step. */
  let served_version = 1;
  function serveJwks(): void {
    answerJwksRequestsWith(() => Response.json({ keys: [{ kid: `v${served_version}` }] }));
  }

  /** A fetch that never answers on its own: it rejects when the download is aborted. */
  function hangUntilAborted(): void {
    fetchCalls = 0;
    globalThis.fetch = ((_input: unknown, init?: Parameters<typeof fetch>[1]) => {
      fetchCalls++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    }) as unknown as typeof fetch;
  }

  beforeEach(() => {
    now = Date.now();
    setSystemTime(new Date(now));
    served_version = 1;
    serveJwks();
  });

  test("downloads the JWKS once for simultaneous loads on a cold cache", async () => {
    const api_server_id = uniqueApiServerId();
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL }).loadJwks(api_server_id),
      ),
    );
    expect(fetchCalls).toBe(1);
    expect(results.every((jwks) => jwks === results[0])).toBe(true);
  });

  test("refreshJwks downloads again at most once per min_refresh_interval_ms", async () => {
    const api_server_id = uniqueApiServerId();
    const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });
    const first = await manager.loadJwks(api_server_id);
    served_version = 2;
    serveJwks();

    for (let i = 0; i < 100; i++) {
      expect(await manager.refreshJwks(api_server_id)).toBe(first);
    }
    expect(fetchCalls).toBe(0);

    advance(MIN_INTERVAL_MS);
    expect(await manager.refreshJwks(api_server_id)).toEqual({ keys: [{ kid: "v2" }] });
    expect(await manager.refreshJwks(api_server_id)).toEqual({ keys: [{ kid: "v2" }] });
    expect(fetchCalls).toBe(1);
  });

  test("refreshJwks takes the interval from min_refresh_interval_ms or its own minIntervalMs", async () => {
    const api_server_id = uniqueApiServerId();
    const manager = new RemoteJwtKeyManager({
      auth_server_url: AUTH_SERVER_URL,
      min_refresh_interval_ms: 5 * 1000,
    });
    await manager.loadJwks(api_server_id);
    fetchCalls = 0;

    advance(5 * 1000);
    await manager.refreshJwks(api_server_id);
    expect(fetchCalls).toBe(1);

    await manager.refreshJwks(api_server_id, { minIntervalMs: 0 });
    expect(fetchCalls).toBe(2);
  });

  test("keeps serving the cached JWKS when a refresh or a reload fails: outage, refusal or timeout", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failures: ReadonlyArray<() => void> = [
        () => answerJwksRequestsWith(() => new Response("unavailable", { status: 503 })),
        () => answerJwksRequestsWith(() => new Response("refused", { status: 403 })),
        () => hangUntilAborted(),
      ];
      for (const fail of failures) {
        const api_server_id = uniqueApiServerId();
        const manager = new RemoteJwtKeyManager({
          auth_server_url: AUTH_SERVER_URL,
          fetch_timeout_ms: 20,
        });
        serveJwks();
        const cached = await manager.loadJwks(api_server_id);

        fail();
        advance(MIN_INTERVAL_MS);
        expect(await manager.refreshJwks(api_server_id)).toBe(cached);
        // Past the cache TTL, loads keep the copy too.
        advance(5 * 60 * 1000);
        expect(await manager.loadJwks(api_server_id)).toBe(cached);
        expect(fetchCalls).toBe(2);
      }
    } finally {
      warn.mockRestore();
    }
  });

  test("reports the failure once the cached JWKS is older than max_stale_ms", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const api_server_id = uniqueApiServerId();
      const manager = new RemoteJwtKeyManager({
        auth_server_url: AUTH_SERVER_URL,
        max_stale_ms: 60 * 60 * 1000,
      });
      await manager.loadJwks(api_server_id);
      answerJwksRequestsWith(() => new Response("refused", { status: 401 }));

      advance(60 * 60 * 1000);
      await manager.loadJwks(api_server_id);
      advance(1);
      expect(manager.loadJwks(api_server_id)).rejects.toBeInstanceOf(
        JwtKeyManagerMisconfigurationError,
      );
    } finally {
      warn.mockRestore();
    }
  });

  test("reports a download that times out as an outage, not a misconfiguration", async () => {
    hangUntilAborted();
    const e = await new RemoteJwtKeyManager({
      auth_server_url: AUTH_SERVER_URL,
      fetch_timeout_ms: 20,
    })
      .loadJwks(uniqueApiServerId())
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(JwtKeyManagerMisconfigurationError);
    expect((e as Error).message).toContain("Timed out after 20 ms");
    expect(fetchCalls).toBe(1);
  });

  test("invalidateJwksCache (deprecated) keeps the cached JWKS and makes the next load a rate-limited refresh", async () => {
    const api_server_id = uniqueApiServerId();
    const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });
    const first = await manager.loadJwks(api_server_id);
    served_version = 2;
    serveJwks();

    for (let i = 0; i < 100; i++) {
      manager.invalidateJwksCache(api_server_id);
      expect(await manager.loadJwks(api_server_id)).toBe(first);
    }
    expect(fetchCalls).toBe(0);

    advance(MIN_INTERVAL_MS);
    manager.invalidateJwksCache(api_server_id);
    expect(await manager.loadJwks(api_server_id)).toEqual({ keys: [{ kid: "v2" }] });
    expect(fetchCalls).toBe(1);
  });
});

describe("isJwksDownloadRefusal", () => {
  test("counts 4xx answers except timeouts and rate limits", () => {
    expect([400, 401, 403, 404, 410].every(isJwksDownloadRefusal)).toBe(true);
    expect([200, 302, 408, 429, 500, 502, 503].some(isJwksDownloadRefusal)).toBe(false);
  });
});
