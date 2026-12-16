import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { processDueAccountDeletionsViaGet, processDueAccountDeletionsViaPost } from "./operation";

// GET  /api/admin/account-deletions/process-due — the scheduled job (cron secret only)
// POST /api/admin/account-deletions/process-due — platform administrators (session only)
export const { GET, POST } = apiRouteHandlers([processDueAccountDeletionsViaGet, processDueAccountDeletionsViaPost]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
