import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { getTestAccountDeletionCancelToken } from "./operation";

// GET /api/test/account-deletion-cancel-token/{email}
export const { GET } = apiRouteHandlers([getTestAccountDeletionCancelToken]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
