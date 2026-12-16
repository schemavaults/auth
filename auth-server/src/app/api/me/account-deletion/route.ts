import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { cancelMyAccountDeletion, getMyAccountDeletion, scheduleMyAccountDeletion } from "./operation";

// GET, POST, DELETE /api/me/account-deletion
export const { GET, POST, DELETE } = apiRouteHandlers([
  getMyAccountDeletion,
  scheduleMyAccountDeletion,
  cancelMyAccountDeletion,
]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
