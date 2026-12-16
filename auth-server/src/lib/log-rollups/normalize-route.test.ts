import { describe, expect, test } from "bun:test";
import { normalizeRoute } from "./normalize-route";

describe("normalizeRoute", () => {
  test("keeps route patterns as they are", () => {
    expect(normalizeRoute("/orgs/[organization_id]/audit-log")).toBe("/orgs/[organization_id]/audit-log");
    expect(normalizeRoute("/api/apps/{app_id}")).toBe("/api/apps/{app_id}");
    expect(normalizeRoute("/api/admin/organizations/enforce-mfa-requirements")).toBe(
      "/api/admin/organizations/enforce-mfa-requirements",
    );
  });

  test("replaces identifiers in concrete paths and drops the query", () => {
    expect(normalizeRoute("/api/admin/users/3f0c1a2b-1111-4222-8333-444455556666/disable?x=1")).toBe(
      "/api/admin/users/:id/disable",
    );
    expect(normalizeRoute("/api/items/12345")).toBe("/api/items/:id");
    expect(normalizeRoute("/auth/reset/AbC123xyz_AbC123xyz_99")).toBe("/auth/reset/:id");
    expect(normalizeRoute("/api/invite/someone%40example.com")).toBe("/api/invite/:id");
  });

  test("is null without a route", () => {
    expect(normalizeRoute(null)).toBeNull();
    expect(normalizeRoute("  ")).toBeNull();
  });
});
