/** Client-safe: used by the server setting's schema too. */

/** Longest sync URL accepted. */
export const MAX_SYNC_URL_LENGTH = 2000;

/** Whether a sync URL is usable: absolute https, no credentials. */
export function isUsableSyncUrl(value: string): boolean {
  if (value.length > MAX_SYNC_URL_LENGTH) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}
