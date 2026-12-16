import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { purgeExpiredLogsViaGet, purgeExpiredLogsViaPost } from "./operation";

// GET  /api/admin/logs/purge-expired — the scheduled job (cron secret only)
// POST /api/admin/logs/purge-expired — platform administrators (session only)
export const { GET, POST } = apiRouteHandlers([purgeExpiredLogsViaGet, purgeExpiredLogsViaPost]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
