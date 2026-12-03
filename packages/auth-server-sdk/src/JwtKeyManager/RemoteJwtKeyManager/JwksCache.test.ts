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
import type { JWKS } from "@schemavaults/jwt";
import { JwksCache, type JwksCachePolicy } from "./JwksCache";

const POLICY: JwksCachePolicy = {
  ttl_ms: 5 * 60 * 1000,
  min_refresh_interval_ms: 30 * 1000,
  max_stale_ms: 60 * 60 * 1000,
};
const KEY = "https://auth.example.com::jwks-cache-test-api";

let now = 0;
function advance(ms: number): void {
  now += ms;
  setSystemTime(new Date(now));
}

let warn: Mock<typeof console.warn>;

beforeEach(() => {
  now = Date.now();
  setSystemTime(new Date(now));
  warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  setSystemTime();
  warn.mockRestore();
});

function jwks(version: number): JWKS {
  return { keys: [{ kid: `keyset-v${version}` }] };
}

/** Stands in for the auth server: counts downloads, answers with `answer`. */
class FakeJwksEndpoint {
  public downloads = 0;
  public answer: () => Promise<JWKS>;

  public constructor(first: JWKS = jwks(1)) {
    this.answer = async () => first;
  }

  public serve(next: JWKS): void {
    this.answer = async () => next;
  }

  public fail(error: Error = new Error("503 Service Unavailable")): void {
    this.answer = async () => {
      throw error;
    };
  }

  public readonly download = (): Promise<JWKS> => {
    this.downloads++;
    return this.answer();
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("JwksCache.load", () => {
  test("shares one download between simultaneous loads on a cold cache", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint();
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        cache.load(KEY, endpoint.download, POLICY),
      ),
    );
    expect(endpoint.downloads).toBe(1);
    expect(new Set(results).size).toBe(1);
  });

  test("serves the cached copy until it expires, then downloads it again once for simultaneous loads", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint(jwks(1));
    const first = await cache.load(KEY, endpoint.download, POLICY);

    advance(POLICY.ttl_ms - 1);
    expect(await cache.load(KEY, endpoint.download, POLICY)).toBe(first);
    expect(endpoint.downloads).toBe(1);

    advance(1);
    endpoint.serve(jwks(2));
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        cache.load(KEY, endpoint.download, POLICY),
      ),
    );
    expect(endpoint.downloads).toBe(2);
    expect(results.every((r) => r === results[0])).toBe(true);
    expect(results[0]).toEqual(jwks(2));
  });

  test("serves the expired copy when downloading it again fails, retrying at most once per interval", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint(jwks(1));
    const first = await cache.load(KEY, endpoint.download, POLICY);

    advance(POLICY.ttl_ms);
    endpoint.fail();
    expect(await cache.load(KEY, endpoint.download, POLICY)).toBe(first);
    expect(endpoint.downloads).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);

    // Within the interval: the stale copy, without asking again.
    for (let i = 0; i < 100; i++) {
      expect(await cache.load(KEY, endpoint.download, POLICY)).toBe(first);
    }
    expect(endpoint.downloads).toBe(2);

    advance(POLICY.min_refresh_interval_ms);
    endpoint.serve(jwks(2));
    expect(await cache.load(KEY, endpoint.download, POLICY)).toEqual(jwks(2));
    expect(endpoint.downloads).toBe(3);
  });

  test("stops serving a copy older than max_stale_ms", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint();
    await cache.load(KEY, endpoint.download, POLICY);

    endpoint.fail(new Error("still down"));
    advance(POLICY.max_stale_ms + 1);
    await expect(cache.load(KEY, endpoint.download, POLICY)).rejects.toThrow(
      "still down",
    );
  });

  test("reports a failure on a cold start to every caller and does not remember it", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint();
    endpoint.fail(new Error("refused"));

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        cache.load(KEY, endpoint.download, POLICY),
      ),
    );
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(endpoint.downloads).toBe(1);

    // No copy to fall back on, so the next request tries again.
    endpoint.serve(jwks(1));
    expect(await cache.load(KEY, endpoint.download, POLICY)).toEqual(jwks(1));
    expect(endpoint.downloads).toBe(2);
  });

  test("frees the key after a download that throws synchronously", async () => {
    const cache = new JwksCache();
    let downloads = 0;
    const throwing = (): Promise<JWKS> => {
      downloads++;
      throw new Error("thrown before any await");
    };
    await expect(cache.load(KEY, throwing, POLICY)).rejects.toThrow(
      "thrown before any await",
    );
    await expect(cache.load(KEY, throwing, POLICY)).rejects.toThrow(
      "thrown before any await",
    );
    expect(downloads).toBe(2);
  });
});

describe("JwksCache.refresh", () => {
  test("downloads again at most once per interval, however often it is asked", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint(jwks(1));
    const first = await cache.load(KEY, endpoint.download, POLICY);

    const interval = POLICY.min_refresh_interval_ms;
    for (let i = 0; i < 1000; i++) {
      expect(await cache.refresh(KEY, endpoint.download, POLICY, interval)).toBe(first);
    }
    expect(endpoint.downloads).toBe(1);

    advance(interval);
    endpoint.serve(jwks(2));
    const refreshed = await Promise.all(
      Array.from({ length: 1000 }, () =>
        cache.refresh(KEY, endpoint.download, POLICY, interval),
      ),
    );
    expect(endpoint.downloads).toBe(2);
    expect(refreshed.every((r) => r === refreshed[0])).toBe(true);
    expect(refreshed[0]).toEqual(jwks(2));
    // The refreshed copy is what loads answer from now on.
    expect(await cache.load(KEY, endpoint.download, POLICY)).toBe(refreshed[0]!);
  });

  test("keeps serving the cached copy to loads while a refresh is downloading", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint(jwks(1));
    const first = await cache.load(KEY, endpoint.download, POLICY);

    advance(POLICY.min_refresh_interval_ms);
    const slow = deferred<JWKS>();
    endpoint.answer = () => slow.promise;
    const refreshing = cache.refresh(
      KEY,
      endpoint.download,
      POLICY,
      POLICY.min_refresh_interval_ms,
    );
    expect(await cache.load(KEY, endpoint.download, POLICY)).toBe(first);

    slow.resolve(jwks(2));
    expect(await refreshing).toEqual(jwks(2));
    expect(await cache.load(KEY, endpoint.download, POLICY)).toEqual(jwks(2));
    expect(endpoint.downloads).toBe(2);
  });

  test("serves the cached copy when the refresh fails (outage or refusal), retrying at most once per interval", async () => {
    for (const error of [
      new Error("503 Service Unavailable"),
      new Error("Timed out"),
      new Error("403 refused"),
    ]) {
      const cache = new JwksCache();
      const endpoint = new FakeJwksEndpoint(jwks(1));
      const first = await cache.load(KEY, endpoint.download, POLICY);
      const interval = POLICY.min_refresh_interval_ms;

      advance(interval);
      endpoint.fail(error);
      for (let i = 0; i < 100; i++) {
        expect(await cache.refresh(KEY, endpoint.download, POLICY, interval)).toBe(first);
      }
      expect(endpoint.downloads).toBe(2);

      advance(interval);
      expect(await cache.refresh(KEY, endpoint.download, POLICY, interval)).toBe(first);
      expect(endpoint.downloads).toBe(3);
    }
  });

  test("downloads on a cold cache, whatever the interval", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint(jwks(1));
    expect(
      await cache.refresh(KEY, endpoint.download, POLICY, POLICY.min_refresh_interval_ms),
    ).toEqual(jwks(1));
    expect(endpoint.downloads).toBe(1);
  });
});

describe("JwksCache.requestRefresh", () => {
  test("makes the next load a rate-limited refresh, without discarding the cached copy", async () => {
    const cache = new JwksCache();
    const endpoint = new FakeJwksEndpoint(jwks(1));
    const first = await cache.load(KEY, endpoint.download, POLICY);
    endpoint.serve(jwks(2));

    // Downloaded less than an interval ago: the cached copy.
    cache.requestRefresh(KEY);
    expect(await cache.load(KEY, endpoint.download, POLICY)).toBe(first);
    expect(endpoint.downloads).toBe(1);

    advance(POLICY.min_refresh_interval_ms);
    cache.requestRefresh(KEY);
    expect(await cache.load(KEY, endpoint.download, POLICY)).toEqual(jwks(2));
    expect(endpoint.downloads).toBe(2);

    // One request, one refresh.
    expect(await cache.load(KEY, endpoint.download, POLICY)).toEqual(jwks(2));
    expect(endpoint.downloads).toBe(2);
  });
});
