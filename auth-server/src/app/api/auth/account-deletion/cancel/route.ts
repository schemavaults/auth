import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { cancelAccountDeletionWithEmailToken } from "./operation";

// POST /api/auth/account-deletion/cancel
export const { POST } = apiRouteHandlers([cancelAccountDeletionWithEmailToken]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
