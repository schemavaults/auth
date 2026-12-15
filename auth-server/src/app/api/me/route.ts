import "server-only";
import type { ServerRuntime } from "next";
import { apiRouteHandlers } from "@/lib/api/app";
import { deleteMyAccount } from "./operation";

// DELETE /api/me
export const { DELETE } = apiRouteHandlers([deleteMyAccount]);

export const runtime: ServerRuntime = "nodejs";
export const dynamic = "force-dynamic";
