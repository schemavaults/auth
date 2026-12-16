import { describe, expect, test } from "bun:test";
import {
  auditEventDimensions,
  clientErrorDimensions,
  serverErrorDimensions,
  userEmailLogDimensions,
} from "./row-dimensions";

const UID = "11111111-1111-4111-8111-111111111111";
const OTHER_UID = "22222222-2222-4222-8222-222222222222";
const CHROME_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Every value a dimension may hold: no account id, address, IP or raw user agent. */
function expectNothingPersonal(dimensions: Record<string, unknown>, ...secrets: string[]): void {
  const text = JSON.stringify(dimensions);
  for (const secret of secrets) expect(text).not.toContain(secret);
}

describe("auditEventDimensions", () => {
  test("keeps the event type, an enumerated reason, the app and coarse device labels", () => {
    const rolled = auditEventDimensions({
      audit_event_id: "e1",
      event_type: "user.sign_in_failed",
      actor_uid: null,
      subject_uid: UID,
      organization_id: "acme",
      client_app_id: "schemavaults-app",
      ip_address: "203.0.113.9",
      user_agent: CHROME_MAC,
      details: { reason: "wrong_password", invitee_email: "someone@example.com" },
    });
    expect(rolled.dimensions).toEqual({
      event_type: "user.sign_in_failed",
      reason: "wrong_password",
      client_app_id: "schemavaults-app",
      in_organization: true,
      browser: "chrome",
      os: "macos",
      device: "desktop",
    });
    expect(rolled.person).toBe(`uid:${UID}`);
    expectNothingPersonal(rolled.dimensions, UID, "acme", "203.0.113.9", "someone@example.com", "131.0");
  });

  test("counts the actor first, then the subject, then the request's address", () => {
    const base = {
      audit_event_id: "e2",
      event_type: "organization.member_removed",
      organization_id: null,
      client_app_id: null,
      user_agent: null,
      details: null,
    };
    expect(auditEventDimensions({ ...base, actor_uid: OTHER_UID, subject_uid: UID, ip_address: null }).person).toBe(
      `uid:${OTHER_UID}`,
    );
    expect(auditEventDimensions({ ...base, actor_uid: null, subject_uid: null, ip_address: "198.51.100.1" }).person).toBe(
      "ip:198.51.100.1",
    );
    expect(auditEventDimensions({ ...base, actor_uid: null, subject_uid: null, ip_address: null }).person).toBe("event:e2");
  });

  test("drops a free-text reason", () => {
    const rolled = auditEventDimensions({
      audit_event_id: "e3",
      event_type: "user.disabled",
      actor_uid: UID,
      subject_uid: null,
      organization_id: null,
      client_app_id: null,
      ip_address: null,
      user_agent: null,
      details: { reason: "Asked by Jane Doe on the phone" },
    });
    expect(rolled.dimensions.reason).toBeNull();
  });
});

describe("serverErrorDimensions", () => {
  test("keeps the error's name, operation and route pattern, never the user", () => {
    const rolled = serverErrorDimensions({
      name: "TypeError",
      op_name: "GET_list_users_handler",
      route: `/api/admin/users/${UID}`,
      uid: UID,
    });
    expect(rolled.dimensions).toEqual({ name: "TypeError", op_name: "GET_list_users_handler", route: "/api/admin/users/:id" });
    expect(rolled.person).toBe(`uid:${UID}`);
    expectNothingPersonal(rolled.dimensions, UID);
  });

  test("involves nobody when no user was signed in", () => {
    expect(serverErrorDimensions({ name: "Error", op_name: null, route: null, uid: null }).person).toBeNull();
  });

  test("reports a name that reads like a message as other", () => {
    expect(serverErrorDimensions({ name: "No user someone@example.com", op_name: null, route: null, uid: null }).dimensions.name).toBe(
      "other",
    );
  });
});

describe("userEmailLogDimensions", () => {
  test("keeps the type, status, source and provider, never the address", () => {
    const rolled = userEmailLogDimensions({
      uid: UID,
      email_type: "password_reset",
      source: "user_request",
      status: "failed",
      recipient: "alex@their-own-name.ca",
    });
    expect(rolled.dimensions).toEqual({
      email_type: "password_reset",
      status: "failed",
      source: "user_request",
      provider: "other",
    });
    expectNothingPersonal(rolled.dimensions, "their-own-name", UID);
  });
});

describe("clientErrorDimensions", () => {
  test("keeps the app, error, SDK and coarse browser labels", () => {
    const rolled = clientErrorDimensions({
      client_app_id: "schemavaults-app",
      name: "ChunkLoadError",
      operation: "login",
      sdk_name: "@schemavaults/auth-client-sdk",
      sdk_version: "0.9.40",
      app_env: "production",
      user_agent: CHROME_MAC,
      reported_uid: UID,
    });
    expect(rolled.dimensions).toEqual({
      client_app_id: "schemavaults-app",
      name: "ChunkLoadError",
      operation: "login",
      sdk_name: "@schemavaults/auth-client-sdk",
      sdk_version: "0.9.40",
      app_env: "production",
      browser: "chrome",
      os: "macos",
    });
    expect(rolled.person).toBe(`uid:${UID}`);
  });
});
