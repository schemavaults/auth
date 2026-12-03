import type { JWKS } from "@schemavaults/jwt";

/** How long a caller trusts a cached JWKS, and how often it may download one. */
export interface JwksCachePolicy {
  /** A downloaded JWKS is served without downloading it again for this long. */
  ttl_ms: number;
  /**
   * The least time between the end of one download and the next forced
   * refresh, and between a failed download and its retry while the cached
   * copy is served instead.
   */
  min_refresh_interval_ms: number;
  /**
   * When a download fails, a JWKS downloaded at most this long ago is served
   * instead of the error.
   */
  max_stale_ms: number;
}

/** Downloads the JWKS of one cache key. */
export type JwksDownload = () => Promise<JWKS>;

interface JwksCacheEntry {
  /** The last JWKS downloaded; null until a download succeeds. */
  jwks: JWKS | null;
  /** When `jwks` was downloaded. */
  fetched_at: number;
  /** When the last download ended, whether it succeeded or failed. */
  settled_at: number;
  /** Whether the last download failed. */
  failed: boolean;
}

/**
 * The JWKS downloaded for each cache key (an auth server and an audience).
 *
 * - One download per key at a time: callers that need it while it runs wait
 *   for the same download, so a cold cache or an expired copy under load
 *   costs one download, not one per request.
 * - A forced {@link refresh} (a token names a keyset the cached copy lacks)
 *   downloads only when the last download ended at least
 *   `min_refresh_interval_ms` ago. Any request can ask for one with a made-up
 *   keyset id, so this bounds what such requests cost the auth server.
 * - A cached copy is only ever replaced by a newer download, never discarded
 *   first: when a download fails, a copy at most `max_stale_ms` old is served
 *   instead (and the download retried at most every
 *   `min_refresh_interval_ms`). The error reaches the caller only when there
 *   is no such copy, as on a cold start.
 */
export class JwksCache {
  private readonly entries = new Map<string, JwksCacheEntry>();
  private readonly in_flight = new Map<string, Promise<JWKS>>();
  private readonly refresh_requested = new Set<string>();

  /** The cached JWKS while it is fresh; downloads it otherwise. */
  public async load(
    key: string,
    download: JwksDownload,
    policy: JwksCachePolicy,
  ): Promise<JWKS> {
    if (this.refresh_requested.delete(key)) {
      return await this.refresh(
        key,
        download,
        policy,
        policy.min_refresh_interval_ms,
      );
    }

    const entry = this.entries.get(key);
    const now = Date.now();
    if (entry?.jwks && now - entry.fetched_at < policy.ttl_ms) {
      return entry.jwks;
    }

    // Expired. While the last download is failing, retry at most every
    // `min_refresh_interval_ms` and serve the old copy meanwhile.
    const stale = usableJwks(entry, policy, now);
    if (
      stale &&
      entry?.failed &&
      now - entry.settled_at < policy.min_refresh_interval_ms
    ) {
      return stale;
    }
    return await this.download(key, download, policy);
  }

  /**
   * Downloads the JWKS again, unless the last download ended less than
   * `min_interval_ms` ago: then the cached copy is the answer. Joins a
   * download already running for the key.
   */
  public async refresh(
    key: string,
    download: JwksDownload,
    policy: JwksCachePolicy,
    min_interval_ms: number,
  ): Promise<JWKS> {
    if (!this.in_flight.has(key)) {
      const entry = this.entries.get(key);
      const now = Date.now();
      const cached = usableJwks(entry, policy, now);
      if (cached && entry && now - entry.settled_at < min_interval_ms) {
        return cached;
      }
    }
    return await this.download(key, download, policy);
  }

  /** Makes the next {@link load} of the key a {@link refresh}. */
  public requestRefresh(key: string): void {
    this.refresh_requested.add(key);
  }

  private async download(
    key: string,
    download: JwksDownload,
    policy: JwksCachePolicy,
  ): Promise<JWKS> {
    const joined = this.in_flight.get(key);
    const pending = joined ?? this.start(key, download);
    try {
      return await pending;
    } catch (e: unknown) {
      const entry = this.entries.get(key);
      const stale = usableJwks(entry, policy, Date.now());
      if (!stale || !entry) {
        throw e;
      }
      if (!joined) {
        console.warn(
          `[JwksCache] Failed to download the JWKS of '${key}'; serving the copy downloaded ${Math.round((Date.now() - entry.fetched_at) / 1000)}s ago until a download succeeds (for at most ${Math.round(policy.max_stale_ms / 1000)}s after it was downloaded):`,
          e,
        );
      }
      return stale;
    }
  }

  private start(key: string, download: JwksDownload): Promise<JWKS> {
    // Called through `then` so that a download that throws synchronously
    // still rejects `pending` after it is registered as in flight.
    const pending: Promise<JWKS> = Promise.resolve()
      .then(download)
      .then(
        (jwks: JWKS): JWKS => {
          const now = Date.now();
          this.entries.set(key, {
            jwks,
            fetched_at: now,
            settled_at: now,
            failed: false,
          });
          return jwks;
        },
        (e: unknown): never => {
          const previous = this.entries.get(key);
          this.entries.set(key, {
            jwks: previous?.jwks ?? null,
            fetched_at: previous?.fetched_at ?? 0,
            settled_at: Date.now(),
            failed: true,
          });
          throw e;
        },
      );
    this.in_flight.set(key, pending);
    // Registered before any caller awaits `pending`, so the key is free again
    // by the time they resume.
    const release = (): void => {
      if (this.in_flight.get(key) === pending) {
        this.in_flight.delete(key);
      }
    };
    pending.then(release, release);
    return pending;
  }
}

/** The cached JWKS, if there is one and it is at most `max_stale_ms` old. */
function usableJwks(
  entry: JwksCacheEntry | undefined,
  policy: JwksCachePolicy,
  now: number,
): JWKS | null {
  if (!entry?.jwks) {
    return null;
  }
  return now - entry.fetched_at <= policy.max_stale_ms ? entry.jwks : null;
}

export default JwksCache;
