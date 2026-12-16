/**
 * A route or path with its identifiers replaced by `:id`, for the log
 * rollups: `/api/admin/users/3f0c…/disable` names an account,
 * `/api/admin/users/:id/disable` does not. Most captured errors already
 * carry the route's pattern (`/orgs/[organization_id]`, kept as it is);
 * this catches the concrete paths recorded where no pattern is known:
 * UUIDs, numbers, long hex strings or tokens, and anything that looks like
 * an e-mail address. Query strings and fragments are dropped. Client-safe.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER = /^\d+$/;
const LONG_TOKEN = /^(?=.*\d)[A-Za-z0-9_-]{20,}$/;
const HEX = /^[0-9a-f]{12,}$/i;
const EMAIL_LIKE = /@|%40/;

/** Longest route kept; longer ones are cut. */
export const MAX_ROUTE_LENGTH = 200;

export function normalizeRoute(route: string | null | undefined): string | null {
  if (typeof route !== "string") return null;
  const path: string = route.split(/[?#]/, 1)[0]?.trim() ?? "";
  if (path === "") return null;
  const segments: string[] = path.split("/");
  const normalized: string[] = segments.map((segment) => {
    if (segment === "" || /^\[.*\]$/.test(segment) || /^\{.*\}$/.test(segment) || segment.startsWith(":")) return segment;
    if (UUID.test(segment) || NUMBER.test(segment) || HEX.test(segment) || LONG_TOKEN.test(segment) || EMAIL_LIKE.test(segment)) {
      return ":id";
    }
    return segment;
  });
  return normalized.join("/").slice(0, MAX_ROUTE_LENGTH);
}

export default normalizeRoute;
