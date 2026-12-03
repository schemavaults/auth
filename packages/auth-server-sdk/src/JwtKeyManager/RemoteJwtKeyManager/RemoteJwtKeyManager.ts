import type { ICacheableJwtKeyManager } from "@/JwtKeyManager/ICacheableJwtKeyManager";
import type {
  IRefreshableJwtKeyManager,
  RefreshJwksOptions,
} from "@/JwtKeyManager/IRefreshableJwtKeyManager";
import type { JWKS } from "@schemavaults/jwt";
import loadRemoteJwks from "./loadRemoteJwks";
import { JwksCache, type JwksCachePolicy } from "./JwksCache";
import {
  type ApiServerId,
  apiServerIdSchema,
  getAuthServerAppId,
} from "@schemavaults/app-definitions";
import getSchemaVaultsAuthServerUri from "@/env/get-schemavaults-auth-server-url";
import loadJwksAccessPrivateKey, {
  JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME,
} from "@/env/loadJwksAccessPrivateKey";
import { JwtKeyManagerMisconfigurationError } from "@/JwtKeyManager/JwtKeyManagerMisconfigurationError";

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_MIN_REFRESH_INTERVAL_MS = 30 * 1000; // 30 seconds
const DEFAULT_MAX_STALE_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_FETCH_TIMEOUT_MS = 10 * 1000; // 10 seconds

export interface IRemoteJwtKeyManagerConstructorOpts {
  auth_server_url?: string;
  debug?: boolean;
  /**
   * How long a downloaded JWKS is used before it is downloaded again.
   * Default: 5 minutes.
   */
  cache_ttl_ms?: number;
  /**
   * A token naming a keyset the cached JWKS lacks makes the JWKS download
   * again, at most once per this interval (counted from the end of the last
   * download). Any request can send such a token, so this bounds what they
   * cost the auth server; it is also how soon a keyset the auth server has
   * just started signing with is picked up. Retries after a failed download
   * are spaced the same way while the cached copy is served. Default: 30
   * seconds; 0 disables the limit.
   */
  min_refresh_interval_ms?: number;
  /**
   * When downloading the JWKS fails (an outage, a timeout, a refusal), a
   * JWKS downloaded at most this long ago keeps verifying tokens and the
   * failure is logged. Only without one does the error reach the route
   * guards. Default: 1 hour.
   */
  max_stale_ms?: number;
  /** A JWKS download that takes longer fails (as an outage). Default: 10 seconds. */
  fetch_timeout_ms?: number;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && value > 0
    ? value
    : fallback;
}

function nonNegativeOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && value >= 0
    ? value
    : fallback;
}

/**
 * Loads the JWKS of this resource server from the auth server
 * (`GET /api/jwks/{audience}`, with a JWKS access assertion) and caches it,
 * shared by every instance in the process (see {@link JwksCache}).
 */
export class RemoteJwtKeyManager
  implements IRefreshableJwtKeyManager, ICacheableJwtKeyManager
{
  private readonly auth_server_url: string;
  private readonly debug: boolean;
  private readonly cache_policy: JwksCachePolicy;
  private readonly fetch_timeout_ms: number;
  private static readonly jwksCache: JwksCache = new JwksCache();

  public constructor({
    auth_server_url = getSchemaVaultsAuthServerUri(),
    ...opts
  }: IRemoteJwtKeyManagerConstructorOpts) {
    this.auth_server_url = auth_server_url;
    this.debug = typeof opts.debug === "boolean" ? opts.debug : false;
    this.cache_policy = {
      ttl_ms: positiveOr(opts.cache_ttl_ms, DEFAULT_CACHE_TTL_MS),
      min_refresh_interval_ms: nonNegativeOr(
        opts.min_refresh_interval_ms,
        DEFAULT_MIN_REFRESH_INTERVAL_MS,
      ),
      max_stale_ms: nonNegativeOr(opts.max_stale_ms, DEFAULT_MAX_STALE_MS),
    };
    this.fetch_timeout_ms = positiveOr(
      opts.fetch_timeout_ms,
      DEFAULT_FETCH_TIMEOUT_MS,
    );
  }

  private cacheKey(audienceId: string): string {
    return `${this.auth_server_url}::${audienceId}`;
  }

  /**
   * @deprecated Use {@link refreshJwks}. No longer discards the cached JWKS:
   * the next {@link loadJwks} of the audience (by any instance) performs the
   * rate-limited {@link refreshJwks} instead.
   */
  public invalidateJwksCache(audienceId: string): void {
    const key = this.cacheKey(audienceId);
    if (this.debug) {
      console.log(
        `[RemoteJwtKeyManager] invalidateJwksCache(audience_id='${audienceId}', cacheKey='${key}') — the next loadJwks refreshes (rate limited)`,
      );
    }
    RemoteJwtKeyManager.jwksCache.requestRefresh(key);
  }

  protected async loadJwksAccessPrivateKey(): Promise<CryptoKey> {
    let jwks_access_private_key: CryptoKey;
    try {
      jwks_access_private_key = await loadJwksAccessPrivateKey(process.env);
    } catch (e: unknown) {
      throw new JwtKeyManagerMisconfigurationError(
        "jwks_access_private_key_unusable",
        `Failed to load the JWKS access private key from the '${JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME}' environment variable: ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    return jwks_access_private_key;
  }

  private assertRemoteAudience(audienceId: ApiServerId): void {
    if (!apiServerIdSchema.safeParse(audienceId).success) {
      throw new Error(
        `Invalid audience to load remote JWKS for: '${audienceId}'`,
      );
    }

    if (audienceId === getAuthServerAppId()) {
      throw new Error(
        `Auth server doesn't need to load remote JWKS; it already has the keys.`,
      );
    }
  }

  private async downloadJwks(audienceId: ApiServerId): Promise<JWKS> {
    const jwks_access_private_key = await this.loadJwksAccessPrivateKey();

    if (this.debug) {
      console.log(
        `[RemoteJwtKeyManager] downloading the JWKS of audience '${audienceId}' (cacheKey='${this.cacheKey(audienceId)}')`,
      );
    }

    return await loadRemoteJwks({
      auth_server_url: this.auth_server_url,
      api_server_id: audienceId,
      jwks_access_private_key,
      debug: this.debug,
      timeout_ms: this.fetch_timeout_ms,
    });
  }

  /**
   * The JWKS of the audience: the cached copy while it is younger than
   * `cache_ttl_ms`, downloaded otherwise (one download at a time per
   * audience, the cached copy served when it fails; see
   * {@link IRemoteJwtKeyManagerConstructorOpts}).
   */
  public async loadJwks(audienceId: ApiServerId): Promise<JWKS> {
    this.assertRemoteAudience(audienceId);
    return await RemoteJwtKeyManager.jwksCache.load(
      this.cacheKey(audienceId),
      () => this.downloadJwks(audienceId),
      this.cache_policy,
    );
  }

  /**
   * Downloads the JWKS of the audience again, unless the last download ended
   * less than `minIntervalMs` ago (default: `min_refresh_interval_ms`): then
   * the cached copy is the answer. The cached copy is kept, and served, until
   * a download succeeds.
   */
  public async refreshJwks(
    audienceId: ApiServerId,
    options: RefreshJwksOptions = {},
  ): Promise<JWKS> {
    this.assertRemoteAudience(audienceId);
    const min_interval_ms: number = nonNegativeOr(
      options.minIntervalMs,
      this.cache_policy.min_refresh_interval_ms,
    );
    if (this.debug) {
      console.log(
        `[RemoteJwtKeyManager] refreshJwks(audience_id='${audienceId}', minIntervalMs=${min_interval_ms})`,
      );
    }
    return await RemoteJwtKeyManager.jwksCache.refresh(
      this.cacheKey(audienceId),
      () => this.downloadJwks(audienceId),
      this.cache_policy,
      min_interval_ms,
    );
  }

  public isConfigured(): boolean {
    if (
      typeof process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME] === "string" &&
      process.env[JWKS_ACCESS_PRIVATE_KEY_ENV_VAR_NAME].length > 0
    ) {
      return true;
    }
    return false;
  }
}

export default RemoteJwtKeyManager;
