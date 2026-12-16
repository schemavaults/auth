import { describe, expect, test } from "bun:test";
import { describeExpiredLogsPurge } from "./describe-expired-logs-purge";

const CUTOFF = Date.UTC(2026, 8, 16);

describe("describeExpiredLogsPurge", () => {
  test("counts each log's deleted rows with its cutoff and retention", () => {
    expect(
      describeExpiredLogsPurge({
        audit_events: { retention_days: 90, deleted: 12, cutoff_ms: CUTOFF },
        server_errors: { retention_days: 1, deleted: 1, cutoff_ms: CUTOFF },
        user_email_log: { retention_days: 90, deleted: 0, cutoff_ms: CUTOFF },
      }),
    ).toBe(
      "Deleted 12 audit events created before 2026-09-16T00:00:00.000Z (retention: 90 days); " +
        "deleted 1 server error created before 2026-09-16T00:00:00.000Z (retention: 1 day); " +
        "deleted 0 e-mail log entries created before 2026-09-16T00:00:00.000Z (retention: 90 days).",
    );
  });

  test("names the setting of a log whose retention is off, and a log that failed", () => {
    const message = describeExpiredLogsPurge({
      audit_events: { retention_days: 0, deleted: 0, cutoff_ms: null },
      server_errors: { retention_days: 90, deleted: 0, cutoff_ms: CUTOFF, failed: true },
      user_email_log: { retention_days: 90, deleted: 2, cutoff_ms: CUTOFF },
    });
    expect(message).toStartWith("Audit events: retention is off (audit_events_retention_days is 0), nothing deleted; ");
    expect(message).toContain("server errors: FAILED to delete those created before 2026-09-16T00:00:00.000Z");
    expect(message).toEndWith("deleted 2 e-mail log entries created before 2026-09-16T00:00:00.000Z (retention: 90 days).");
  });
});
