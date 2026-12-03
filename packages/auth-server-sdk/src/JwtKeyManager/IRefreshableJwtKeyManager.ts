import type { JWKS } from "@schemavaults/jwt";
import type { IJwtKeyManager } from "./IJwtKeyManager";

export interface RefreshJwksOptions {
  /**
   * Download the JWKS again only when the last download ended at least this
   * long ago; otherwise answer the cached copy. Defaults to the key manager's
   * own interval (`RemoteJwtKeyManager`: `min_refresh_interval_ms`, 30 s).
   */
  minIntervalMs?: number;
}

/**
 * A key manager that caches the JWKS and can download it again before the
 * cached copy expires: when a token names a keyset the cached copy does not
 * hold, because the auth server may have started signing with a new one.
 *
 * Any request can name a made-up keyset, unauthenticated ones included, so
 * `refreshJwks()` must be rate limited (at most one download per
 * `minIntervalMs`) and must keep serving the cached copy until a new one has
 * arrived, rather than discarding it first.
 */
export interface IRefreshableJwtKeyManager extends IJwtKeyManager {
  /**
   * The JWKS of the audience, downloaded again unless the last download
   * ended less than `minIntervalMs` ago (then the cached copy).
   */
  refreshJwks(audienceId: string, options?: RefreshJwksOptions): Promise<JWKS>;
}

export function isRefreshableJwtKeyManager(
  manager: IJwtKeyManager,
): manager is IRefreshableJwtKeyManager {
  return (
    "refreshJwks" in manager && typeof manager.refreshJwks === "function"
  );
}
