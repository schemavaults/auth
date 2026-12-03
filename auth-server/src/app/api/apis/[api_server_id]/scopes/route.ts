import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { createApiServerScope, listApiServerScopes, syncApiServerScopes } from "./operation";

// GET, POST, PUT /api/apis/{api_server_id}/scopes
export const { GET, POST, PUT } = apiRouteHandlers([
  listApiServerScopes,
  createApiServerScope,
  syncApiServerScopes,
]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
