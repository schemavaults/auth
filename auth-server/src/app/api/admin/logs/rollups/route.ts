import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { listLogRollups } from "./operation";

// GET /api/admin/logs/rollups
export const { GET } = apiRouteHandlers([listLogRollups]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
