import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { rollUpLogsViaGet, rollUpLogsViaPost } from "./operation";

// GET  /api/admin/logs/roll-up — the scheduled job (cron secret only)
// POST /api/admin/logs/roll-up — platform administrators (session only)
export const { GET, POST } = apiRouteHandlers([rollUpLogsViaGet, rollUpLogsViaPost]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
