import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { expireTestAccountDeletionGracePeriod } from "./operation";

// POST /api/test/seed/expire-account-deletion-grace-period
export const { POST } = apiRouteHandlers([expireTestAccountDeletionGracePeriod]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
