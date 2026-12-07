import "server-only";
import { getAuthServerUrl } from "@schemavaults/app-definitions";

/** The deployment's configured auth server URL, or null when it cannot be read. */
export function configuredAuthServerUrl(): string | null {
  try {
    return getAuthServerUrl();
  } catch {
    // A malformed SCHEMAVAULTS_AUTH_SERVER_URL fails loudly elsewhere; the
    // request's own Host still identifies the auth server here.
    return null;
  }
}
