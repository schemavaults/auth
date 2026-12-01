import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { revokeInviteCode } from "./operation";

// DELETE /api/admin/invite-codes/{invite_code}
export const { DELETE } = apiRouteHandlers([revokeInviteCode]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
