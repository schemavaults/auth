import isValidUuid from "@/is-valid-uuid";
import type { IJwtKeyManager } from "@/JwtKeyManager";
import { isCacheableJwtKeyManager } from "./ICacheableJwtKeyManager";
import { isRefreshableJwtKeyManager } from "./IRefreshableJwtKeyManager";
import {
  type ApiServerId,
  apiServerIdSchema,
} from "@schemavaults/app-definitions";
import type { JWKS } from "@schemavaults/jwt";
import { JwtDecodingKeysetNotFoundError } from "./JwtDecodingKeysetNotFoundError";
import { JwtKeyManagerMisconfigurationError } from "./JwtKeyManagerMisconfigurationError";
import type { IDecodeAuthTokenKeys } from "./loadJwtDecodingKeysFromJwks";
import { loadImportedJwtDecodingKeys } from "./importedJwtDecodingKeys";

export {
  loadJwtDecodingKeysFromJwks,
  type IDecodeAuthTokenKeys,
} from "./loadJwtDecodingKeysFromJwks";

export interface ILoadJwtDecodingKeysOptions {
  audience_id: ApiServerId;
  keyset_id: string;
  keys_manager: IJwtKeyManager;
  debug?: boolean;
}

/** Calls the key manager, keeping misconfigurations recognizable. */
async function fromKeyManager(
  description: string,
  load: () => Promise<JWKS>,
): Promise<JWKS> {
  let jwks: JWKS;
  try {
    jwks = await load();
  } catch (e: unknown) {
    console.error(`Failed to ${description}: `, e);
    if (e instanceof JwtKeyManagerMisconfigurationError) {
      throw e;
    }
    throw new Error(`Failed to ${description}!`, { cause: e });
  }

  if (
    !jwks ||
    typeof jwks !== "object" ||
    !("keys" in jwks) ||
    !Array.isArray(jwks.keys)
  ) {
    throw new TypeError("Invalid JWKS; not an object or missing 'keys' array!");
  }
  return jwks;
}

/**
 * The JWKS downloaded again for a token whose keyset the cached copy lacks,
 * or null when the key manager cannot refresh it.
 */
async function refreshJwks(
  keys_manager: IJwtKeyManager,
  audience_id: ApiServerId,
): Promise<JWKS | null> {
  if (isRefreshableJwtKeyManager(keys_manager)) {
    // Rate limited by the key manager: the cached copy while the last
    // download is recent.
    return await fromKeyManager("refresh JWKS from key manager", () =>
      keys_manager.refreshJwks(audience_id),
    );
  }
  if (isCacheableJwtKeyManager(keys_manager)) {
    // Key managers written before refreshJwks() existed.
    return await fromKeyManager("reload JWKS from key manager", () => {
      keys_manager.invalidateJwksCache(audience_id);
      return keys_manager.loadJwks(audience_id);
    });
  }
  return null;
}

/**
 * The keys that verify and decrypt tokens of `keyset_id`, from the key
 * manager's JWKS for `audience_id`.
 *
 * A keyset the JWKS lacks may be one the auth server has just started
 * signing with, so a refreshable key manager is asked to download the JWKS
 * again once. That refresh is rate limited by the key manager and keeps its
 * cached copy until a new one arrives: a token naming a made-up keyset (any
 * request can send one) ends in {@link JwtDecodingKeysetNotFoundError}
 * for that request alone, at the cost of at most one download per interval.
 *
 * @throws {JwtDecodingKeysetNotFoundError} The keyset is not in the JWKS.
 * @throws {JwtKeyManagerMisconfigurationError} The key manager cannot load
 *   any JWKS because of the server's configuration.
 */
export async function loadJwtDecodingKeys({
  keys_manager,
  keyset_id,
  audience_id,
  ...opts
}: ILoadJwtDecodingKeysOptions): Promise<IDecodeAuthTokenKeys> {
  const debug: boolean = opts.debug ?? false;

  if (!apiServerIdSchema.safeParse(audience_id).success) {
    throw new TypeError(
      `Invalid audience ID to load JWT decoding keys for: '${audience_id}'`,
    );
  } else if (!isValidUuid(keyset_id)) {
    throw new TypeError("Expected 'keyset_id' to be a valid UUID!");
  }

  const jwks: JWKS = await fromKeyManager("load JWKS from key manager", () =>
    keys_manager.loadJwks(audience_id),
  );

  try {
    return await loadImportedJwtDecodingKeys(jwks, keyset_id, debug);
  } catch (e: unknown) {
    if (!(e instanceof JwtDecodingKeysetNotFoundError)) {
      throw e;
    }
    if (debug) {
      console.log(
        `[loadJwtDecodingKeys] Keyset '${keyset_id}' not found in cached JWKS — refreshing it (rate limited) and retrying`,
      );
    }
    const refreshed: JWKS | null = await refreshJwks(keys_manager, audience_id);
    if (refreshed === null || refreshed === jwks) {
      // Nothing new to look in: the key manager cannot refresh, or it
      // answered the same copy (refreshed recently, or the download failed).
      throw e;
    }
    return await loadImportedJwtDecodingKeys(refreshed, keyset_id, debug);
  }
}

export default loadJwtDecodingKeys;
