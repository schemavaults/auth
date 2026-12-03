// A token's header names its keyset before anything about the token is
// verified, so any request can name a keyset the resource server has never
// seen. loadJwtDecodingKeys asks the key manager to download the JWKS again
// for such a token (the auth server may have started signing with a new
// keyset), which must neither cost the auth server a download per request
// nor evict the keys that verify everyone else's tokens.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  spyOn,
  test,
  type Mock,
} from "bun:test";
import {
  generateNewJwtKeySet,
  SigningKeyPairFactory,
  to_public_jwks,
  type JWKS,
  type JWT_Keys,
} from "@schemavaults/jwt";
import { JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME } from "@/env/loadJwksAccessPrivateKey";
import { DatabaseConnectedJwtKeyManager } from "./DatabaseConnectedJwtKeyManager";
import type { ICacheableJwtKeyManager } from "./ICacheableJwtKeyManager";
import MockJwtKeySetsStore from "./JsonWebKeySetsStore/MockJwtKeySetsStore";
import { JwtDecodingKeysetNotFoundError } from "./JwtDecodingKeysetNotFoundError";
import { JwtKeyManagerMisconfigurationError } from "./JwtKeyManagerMisconfigurationError";
import { loadJwtDecodingKeys } from "./loadJwtDecodingKeys";
import { RemoteJwtKeyManager } from "./RemoteJwtKeyManager";

const AUTH_SERVER_URL = "https://auth.example.com";
const MIN_INTERVAL_MS = 30 * 1000;
const environment = "test" as const;

let testCounter = 0;
function uniqueApiServerId(): string {
  testCounter++;
  return `decoding-keys-test-api-${testCounter}`;
}

const originalFetch = globalThis.fetch;
const originalPrivateKey = process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME];
let downloads = 0;
let now = 0;
let silenced: Mock<(...args: unknown[]) => void>[] = [];

function advance(ms: number): void {
  now += ms;
  setSystemTime(new Date(now));
}

/** The auth server's JWKS endpoint answers with `respond()`. */
function authServerAnswers(respond: () => Response | Promise<Response>): void {
  globalThis.fetch = (async () => {
    downloads++;
    return await respond();
  }) as unknown as typeof fetch;
}

async function keysets(
  api_server_id: string,
  count: number,
): Promise<JWT_Keys[]> {
  return await Promise.all(
    Array.from({ length: count }, () =>
      generateNewJwtKeySet({ audience_id: api_server_id, environment }),
    ),
  );
}

async function serve(...active: JWT_Keys[]): Promise<void> {
  const jwks: JWKS = await to_public_jwks(active);
  authServerAnswers(() => Response.json(jwks));
}

function load(
  keys_manager: RemoteJwtKeyManager | ICacheableJwtKeyManager,
  audience_id: string,
  keyset_id: string,
) {
  return loadJwtDecodingKeys({ keys_manager, audience_id, keyset_id });
}

beforeEach(async () => {
  const [private_key] = await new SigningKeyPairFactory().generate("base64url");
  process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] = private_key;
  downloads = 0;
  now = Date.now();
  setSystemTime(new Date(now));
  // Each made-up keyset is logged; keep the test output readable.
  silenced = [
    spyOn(console, "warn").mockImplementation(() => {}),
    spyOn(console, "error").mockImplementation(() => {}),
    spyOn(console, "log").mockImplementation(() => {}),
  ];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setSystemTime();
  for (const spy of silenced) spy.mockRestore();
  if (originalPrivateKey === undefined) {
    delete process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME];
  } else {
    process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] = originalPrivateKey;
  }
});

describe("loadJwtDecodingKeys with a RemoteJwtKeyManager", () => {
  test("1,000 tokens naming made-up keysets cost at most one extra download, each fails as not found, and known keysets keep loading", async () => {
    const api_server_id = uniqueApiServerId();
    const [current] = await keysets(api_server_id, 1);
    await serve(current!);
    const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });
    await load(manager, api_server_id, current!.keyset_id);
    expect(downloads).toBe(1);

    // The cached copy is old enough to refresh once.
    advance(MIN_INTERVAL_MS);
    const simultaneous = await Promise.allSettled(
      Array.from({ length: 500 }, () =>
        load(manager, api_server_id, crypto.randomUUID()),
      ),
    );
    for (let i = 0; i < 500; i++) {
      await expect(
        load(manager, api_server_id, crypto.randomUUID()),
      ).rejects.toBeInstanceOf(JwtDecodingKeysetNotFoundError);
    }
    for (const result of simultaneous) {
      expect(result.status).toBe("rejected");
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(
        JwtDecodingKeysetNotFoundError,
      );
    }
    expect(downloads).toBe(2);

    // The keys legitimate tokens need were never evicted.
    await load(manager, api_server_id, current!.keyset_id);
    expect(downloads).toBe(2);
  });

  test("picks up a keyset the auth server started signing with within min_refresh_interval_ms", async () => {
    const api_server_id = uniqueApiServerId();
    const [old_keyset, new_keyset] = await keysets(api_server_id, 2);
    await serve(old_keyset!);
    const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });
    await load(manager, api_server_id, old_keyset!.keyset_id);
    expect(downloads).toBe(1);

    // Rotation: the auth server publishes the new keyset and signs with it.
    await serve(old_keyset!, new_keyset!);
    advance(MIN_INTERVAL_MS - 1);
    await expect(
      load(manager, api_server_id, new_keyset!.keyset_id),
    ).rejects.toBeInstanceOf(JwtDecodingKeysetNotFoundError);
    expect(downloads).toBe(1);

    advance(1);
    const keys = await load(manager, api_server_id, new_keyset!.keyset_id);
    expect(keys.keyset_id).toBe(new_keyset!.keyset_id);
    expect(downloads).toBe(2);
    // Long before the 5-minute TTL; old tokens still verify.
    await load(manager, api_server_id, old_keyset!.keyset_id);
    expect(downloads).toBe(2);
  });

  test("keeps loading known keysets, and answers not found for unknown ones, when the refresh fails", async () => {
    const failures: ReadonlyArray<() => Response> = [
      () => new Response("unavailable", { status: 503 }),
      () => new Response("refused", { status: 403 }),
      () => {
        throw new TypeError("fetch failed");
      },
    ];
    for (const failure of failures) {
      const api_server_id = uniqueApiServerId();
      const [current] = await keysets(api_server_id, 1);
      await serve(current!);
      const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });
      await load(manager, api_server_id, current!.keyset_id);

      authServerAnswers(failure);
      advance(MIN_INTERVAL_MS);
      // A refusal of the refresh is not a misconfiguration while a good copy
      // is cached: the made-up keyset is this request's problem alone.
      await expect(
        load(manager, api_server_id, crypto.randomUUID()),
      ).rejects.toBeInstanceOf(JwtDecodingKeysetNotFoundError);
      const keys = await load(manager, api_server_id, current!.keyset_id);
      expect(keys.keyset_id).toBe(current!.keyset_id);
    }
  });

  test("a refused download on a cold start is still a misconfiguration", async () => {
    authServerAnswers(() => new Response("refused", { status: 401 }));
    const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });
    await expect(
      load(manager, uniqueApiServerId(), crypto.randomUUID()),
    ).rejects.toBeInstanceOf(JwtKeyManagerMisconfigurationError);
  });

  test("imports a keyset's keys once per downloaded JWKS", async () => {
    const api_server_id = uniqueApiServerId();
    const [current] = await keysets(api_server_id, 1);
    await serve(current!);
    const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });

    const [first, second] = await Promise.all([
      load(manager, api_server_id, current!.keyset_id),
      load(manager, api_server_id, current!.keyset_id),
    ]);
    const third = await load(manager, api_server_id, current!.keyset_id);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);

    // A new download is imported afresh.
    advance(5 * 60 * 1000);
    const after_download = await load(manager, api_server_id, current!.keyset_id);
    expect(downloads).toBe(2);
    expect(after_download).not.toBe(first);
    expect(after_download.verification_key).not.toBe(first.verification_key);
  });

  test("refreshes an empty cached JWKS like one that lacks the keyset", async () => {
    const api_server_id = uniqueApiServerId();
    const [current] = await keysets(api_server_id, 1);
    authServerAnswers(() => Response.json({ keys: [] }));
    const manager = new RemoteJwtKeyManager({ auth_server_url: AUTH_SERVER_URL });
    await expect(
      load(manager, api_server_id, current!.keyset_id),
    ).rejects.toBeInstanceOf(JwtDecodingKeysetNotFoundError);

    await serve(current!);
    advance(MIN_INTERVAL_MS);
    const keys = await load(manager, api_server_id, current!.keyset_id);
    expect(keys.keyset_id).toBe(current!.keyset_id);
  });
});

describe("loadJwtDecodingKeys with other key managers", () => {
  test("still refreshes key managers that only implement the deprecated invalidateJwksCache()", async () => {
    const audience_id = uniqueApiServerId();
    const [old_keyset, new_keyset] = await keysets(audience_id, 2);
    // Caches the JWKS until invalidateJwksCache() is called.
    let cached: JWKS = await to_public_jwks([old_keyset!]);
    const published: JWKS = await to_public_jwks([old_keyset!, new_keyset!]);
    let loads = 0;
    let invalidations = 0;
    const legacy: ICacheableJwtKeyManager = {
      loadJwks: async () => {
        loads++;
        return cached;
      },
      invalidateJwksCache: () => {
        invalidations++;
        cached = published;
      },
      isConfigured: () => true,
    };

    const keys = await load(legacy, audience_id, new_keyset!.keyset_id);
    expect(keys.keyset_id).toBe(new_keyset!.keyset_id);
    expect(invalidations).toBe(1);
    expect(loads).toBe(2);
  });

  test("does not ask key managers without a cache to load the JWKS twice", async () => {
    const audience_id = uniqueApiServerId();
    const store = new MockJwtKeySetsStore();
    const [stored] = await keysets(audience_id, 1);
    await store.storeKeySet(stored!);
    class StoreKeyManager extends DatabaseConnectedJwtKeyManager {
      public loads = 0;
      public override async loadJwks(audienceId: string): Promise<JWKS> {
        this.loads++;
        return await super.loadJwks(audienceId);
      }
      public isConfigured(): boolean {
        return true;
      }
    }
    const manager = new StoreKeyManager(store);

    await expect(
      loadJwtDecodingKeys({
        keys_manager: manager,
        audience_id,
        keyset_id: crypto.randomUUID(),
      }),
    ).rejects.toBeInstanceOf(JwtDecodingKeysetNotFoundError);
    expect(manager.loads).toBe(1);

    const keys = await loadJwtDecodingKeys({
      keys_manager: manager,
      audience_id,
      keyset_id: stored!.keyset_id,
    });
    expect(keys.keyset_id).toBe(stored!.keyset_id);
  });
});
