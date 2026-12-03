import { type JWKS, importAsymmetricJWK } from "@schemavaults/jwt";
import { JwtDecodingKeysetNotFoundError } from "./JwtDecodingKeysetNotFoundError";

export interface IDecodeAuthTokenKeys {
  keyset_id: string;
  verification_key: CryptoKey;
  decryption_key: CryptoKey;
}

export async function loadJwtDecodingKeysFromJwks(
  {
    keyset_id,
    jwks,
  }: {
    keyset_id: string;
    jwks: JWKS;
  },
  debug: boolean = false,
): Promise<IDecodeAuthTokenKeys> {
  if (jwks.keys.length === 0) {
    throw new JwtDecodingKeysetNotFoundError(
      keyset_id,
      "JWKS appears to be empty, cannot extract decoding keys from empty set!",
    );
  }

  if (debug) {
    console.log(
      `loadJwtDecodingKeysFromJwks(keyset_id='${keyset_id}', jwks.keys.length='${jwks.keys.length}')`,
    );
  }

  // Loop over keys in JWKS and find the required keys
  let verification_key: CryptoKey | undefined = undefined;
  let decryption_key: CryptoKey | undefined = undefined;
  function allRequiredKeysFound(): boolean {
    return verification_key && decryption_key ? true : false;
  }
  for (const key of jwks.keys) {
    const kid = key.kid;
    if (typeof kid !== "string") {
      throw new TypeError(`Invalid JWK in JWKS; missing 'kid' string!`);
    }
    if (kid === `${keyset_id}-verification`) {
      verification_key = await importAsymmetricJWK(key);
      if (allRequiredKeysFound()) {
        break; // exit early if keys have been found
      } else {
        continue;
      }
    } else if (kid === `${keyset_id}-decryption`) {
      decryption_key = await importAsymmetricJWK(key);
      if (allRequiredKeysFound()) {
        break; // exit early if keys have been found
      } else {
        continue;
      }
    } else {
      continue; // not a match
    }
  }

  const foundRequiredDecodingKeys: boolean = allRequiredKeysFound();
  if (foundRequiredDecodingKeys && verification_key && decryption_key) {
    return {
      keyset_id,
      verification_key,
      decryption_key,
    } satisfies IDecodeAuthTokenKeys;
  }

  // Else, not all keys were found-- handle failure gracefully

  const listOfKidsInJwks: string = jwks.keys
    .map((k) => `'${k.kid}'`)
    .join(", ");
  if (!verification_key && !decryption_key) {
    console.warn(
      `Missing both verification and decryption keys for keyset '${keyset_id}' from available keys: `,
      listOfKidsInJwks,
    );
    throw new JwtDecodingKeysetNotFoundError(
      keyset_id,
      `Missing both verification and decryption keys for keyset '${keyset_id}'`,
    );
  } else if (!verification_key) {
    console.warn(
      `Missing verification key for keyset '${keyset_id}' from available keys: `,
      listOfKidsInJwks,
    );
    throw new JwtDecodingKeysetNotFoundError(
      keyset_id,
      `Missing verification key for keyset '${keyset_id}'`,
    );
  } else if (!decryption_key) {
    console.warn(
      `Missing decryption key for keyset '${keyset_id}' from available keys: `,
      listOfKidsInJwks,
    );
    throw new JwtDecodingKeysetNotFoundError(
      keyset_id,
      `Missing decryption key for keyset '${keyset_id}'`,
    );
  } else {
    throw new Error("Error handling missing JWT decoding keys gracefully!");
  }
}
