import { z, requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { LogRollupDay, logRollupsQuerySchema } from "@/lib/api/domain-schemas/admin";
import { adminErrorResponses, ErrorResponse, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { listRollups, type RollupDayWithRows } from "@/lib/auth-db/log-rollups";
import captureServerException from "@/lib/captureServerException";
import { DAY_MS, utcDayStartMs } from "@/lib/log-rollups/rollup-logs";

const ROUTE = "/api/admin/logs/rollups";

/** Most days one request may cover. */
export const MAX_ROLLUP_EXPORT_DAYS = 366;

export const listLogRollups = defineOperation({
  method: "get",
  path: ROUTE,
  summary: "Export the anonymized log counts",
  description:
    "Returns the anonymized daily counts the log roll-up job (`/api/admin/logs/roll-up`) kept between two UTC days (inclusive, at most 366 days), oldest first, optionally for one log. " +
    "Each day lists its rows: what was counted (`dimensions`), the number of events and of distinct people. The counts name no account, e-mail address or IP address, and are kept after the logs themselves are purged.",
  tags: [API_TAGS.admin],
  auth: requireAuth({ schemes: sessionSchemes, routeGuard: "admin" }),
  request: { query: logRollupsQuerySchema },
  responses: {
    200: {
      description: "The rolled-up days in the range",
      schema: z.object({ success: z.literal(true), message: z.string(), data: z.object({ days: z.array(LogRollupDay) }) }),
    },
    400: { description: "`to` is before `from`, or the range is longer than 366 days", schema: ErrorResponse },
    ...validationErrorResponse,
    ...adminErrorResponses,
    500: { description: "Failed to read the log rollups", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db } = ctx.context;
    const { from, to, log } = ctx.query;

    const span_days: number = (utcDayStartMs(to) - utcDayStartMs(from)) / DAY_MS + 1;
    if (span_days < 1) {
      return ctx.json(400, { success: false, message: "`to` must not be before `from`" });
    }
    if (span_days > MAX_ROLLUP_EXPORT_DAYS) {
      return ctx.json(400, { success: false, message: `At most ${MAX_ROLLUP_EXPORT_DAYS} days per request` });
    }

    let days: RollupDayWithRows[];
    try {
      days = await listRollups(db, { from, to, log: log ?? null });
    } catch (e: unknown) {
      await captureServerException(db, e, { op_name: "GET_log_rollups_handler.listRollups", route: ROUTE, uid: user.uid });
      return ctx.json(500, { success: false, message: "Failed to read the log rollups!" });
    }

    return ctx.json(200, {
      success: true,
      message: `${days.length} rolled-up day(s)`,
      data: {
        days: days.map((day) => ({
          log: day.log,
          day: day.day,
          rolled_up_at: day.rolled_up_at,
          min_group_size: day.min_group_size,
          rows_read: day.rows_read,
          synced_at: day.synced_at,
          rows: day.rows,
        })),
      },
    });
  },
});
