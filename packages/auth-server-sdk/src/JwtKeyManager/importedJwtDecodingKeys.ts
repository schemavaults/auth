import type { JWKS } from "@schemavaults/jwt";
import {
  type IDecodeAuthTokenKeys,
  loadJwtDecodingKeysFromJwks,
} from "./loadJwtDecodingKeysFromJwks";

/**
 * The decoding keys imported from each JWKS a key manager returned, by keyset
 * id. A key manager that caches its JWKS (`RemoteJwtKeyManager`) returns the
 * same object until it downloads a new one, so each keyset's keys are imported
 * once instead of on every request. A new download is a new object whose keys
 * are imported afresh, and the WeakMap lets the old object's keys go with it.
 * Only keysets that were found are kept: a made-up keyset id costs one scan
 * of the JWKS and leaves nothing behind.
 */
const imported_keys = new WeakMap<
  JWKS,
  Map<string, Promise<IDecodeAuthTokenKeys>>
>();

/**
 * {@link loadJwtDecodingKeysFromJwks}, imported once per JWKS object and
 * keyset id. Callers share the returned keys, which are frozen.
 */
export function loadImportedJwtDecodingKeys(
  jwks: JWKS,
  keyset_id: string,
  debug: boolean = false,
): Promise<IDecodeAuthTokenKeys> {
  let keysets = imported_keys.get(jwks);
  if (!keysets) {
    keysets = new Map();
    imported_keys.set(jwks, keysets);
  }
  const imported = keysets;

  const cached = imported.get(keyset_id);
  if (cached) {
    return cached;
  }

  const pending: Promise<IDecodeAuthTokenKeys> = loadJwtDecodingKeysFromJwks(
    { keyset_id, jwks },
    debug,
  ).then((keys): IDecodeAuthTokenKeys => Object.freeze(keys));
  imported.set(keyset_id, pending);
  pending.catch((): void => {
    if (imported.get(keyset_id) === pending) {
      imported.delete(keyset_id);
    }
  });
  return pending;
}

export default loadImportedJwtDecodingKeys;
