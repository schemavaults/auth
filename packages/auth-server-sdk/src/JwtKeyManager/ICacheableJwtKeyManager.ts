import type { IJwtKeyManager } from "./IJwtKeyManager";

/**
 * @deprecated Implement `IRefreshableJwtKeyManager` (`refreshJwks()`)
 * instead. Key managers with only `invalidateJwksCache()` are still refreshed
 * when a token names an unknown keyset, by `invalidateJwksCache()` followed by
 * `loadJwks()`, so that pair must be rate limited by the implementation.
 */
export interface ICacheableJwtKeyManager extends IJwtKeyManager {
  /**
   * @deprecated Use `refreshJwks()` from `IRefreshableJwtKeyManager`.
   * On `RemoteJwtKeyManager` this no longer discards the cached JWKS: the next
   * `loadJwks()` performs the rate-limited `refreshJwks()` instead.
   */
  invalidateJwksCache(audienceId: string): void;
}

export function isCacheableJwtKeyManager(
  manager: IJwtKeyManager,
): manager is ICacheableJwtKeyManager {
  return (
    "invalidateJwksCache" in manager &&
    typeof manager.invalidateJwksCache === "function"
  );
}
