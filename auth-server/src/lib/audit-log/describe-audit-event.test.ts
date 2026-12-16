import { describe, expect, test } from "bun:test";
import type { AuditLogEntry } from "./audit-log-entry-schema";
import { AUDIT_EVENT_LABELS, describeAuditEvent, isWarningAuditEvent } from "./describe-audit-event";
import { auditEventTypes, isAuditEventType } from "./event-types";

const ME = "0b6f1f9e-58c5-4c0e-9d34-2f4f3f5f7a10";
const OTHER = "7c1d2c64-0f1b-4f0e-8a55-6d1f2b3c4d5e";

function entry(overrides: Partial<AuditLogEntry>): AuditLogEntry {
  return {
    audit_event_id: "3f2b1a90-1111-4222-8333-444455556666",
    created_at: 1700000000000,
    event_type: "user.signed_in",
    actor: { uid: ME, email: "me@example.com" },
    subject: { uid: ME, email: "me@example.com" },
    organization_id: null,
    client_app_id: null,
    ip_address: null,
    user_agent: null,
    details: null,
    ...overrides,
  };
}

describe("describeAuditEvent", () => {
  test("every event type has a label and a sentence", () => {
    for (const event_type of auditEventTypes) {
      expect(AUDIT_EVENT_LABELS[event_type].length).toBeGreaterThan(0);
      const sentence = describeAuditEvent(entry({ event_type }), ME);
      expect(sentence.endsWith(".")).toBe(true);
      expect(sentence).not.toContain("undefined");
      expect(sentence).not.toContain("null");
    }
  });

  test("says 'You' to the viewer and the address to everyone else", () => {
    const signed_in = entry({ client_app_id: "notes-app", details: { mfa: true } });
    expect(describeAuditEvent(signed_in, ME)).toBe("You signed in to notes-app with multi-factor authentication.");
    expect(describeAuditEvent(signed_in)).toBe(
      "me@example.com signed in to notes-app with multi-factor authentication.",
    );
  });

  test("names both parties of an organization event", () => {
    const added = entry({
      event_type: "organization.member_added",
      actor: { uid: OTHER, email: "owner@example.com" },
      organization_id: "acme",
      details: { role: "member" },
    });
    expect(describeAuditEvent(added, ME)).toBe("owner@example.com added you to the organization as member.");
    expect(describeAuditEvent(added, OTHER)).toBe("You added me@example.com to the organization as member.");
  });

  test("names an invitee by what the invitation was made out to", () => {
    const by_uid = entry({
      event_type: "organization.invitation_sent",
      actor: { uid: OTHER, email: "owner@example.com" },
      subject: { uid: ME, email: null },
    });
    expect(describeAuditEvent(by_uid)).toBe(`owner@example.com invited the user with id ${ME} to the organization.`);
    expect(describeAuditEvent(by_uid, ME)).toBe("owner@example.com invited you to the organization.");
    const by_email = entry({
      event_type: "organization.invitation_declined",
      actor: { uid: null, email: "teammate@example.com" },
      subject: { uid: null, email: "teammate@example.com" },
    });
    expect(describeAuditEvent(by_email)).toBe("teammate@example.com declined the invitation.");
    const declined_by_uid = entry({
      event_type: "organization.invitation_declined",
      actor: { uid: ME, email: null },
      subject: { uid: ME, email: null },
    });
    expect(describeAuditEvent(declined_by_uid)).toBe(`The user with id ${ME} declined the invitation.`);
  });

  test("a removal by the server has no actor", () => {
    const removed = entry({
      event_type: "organization.member_removed",
      actor: null,
      details: { reason: "mfa_requirement_grace_period_ended" },
    });
    expect(describeAuditEvent(removed, ME)).toBe(
      "You were removed from the organization because the grace period to enable multi-factor authentication ended.",
    );
    expect(describeAuditEvent(removed)).toBe(
      "me@example.com was removed from the organization because the grace period to enable multi-factor authentication ended.",
    );
  });

  test("names the app whose service account joined or left the organization", () => {
    const added = entry({
      event_type: "organization.service_account_added",
      subject: { uid: OTHER, email: "notes-app@service-accounts.invalid" },
      organization_id: "acme",
      client_app_id: "notes-app",
      details: { app_id: "notes-app", role: "member" },
    });
    expect(describeAuditEvent(added, ME)).toBe(
      "You made the service account of notes-app a member of the organization.",
    );
    const removed = { ...added, event_type: "organization.service_account_removed" as const };
    expect(describeAuditEvent(removed)).toBe(
      "me@example.com removed the service account of notes-app from the organization.",
    );
    expect(isWarningAuditEvent("organization.service_account_removed")).toBe(true);
    expect(isWarningAuditEvent("organization.service_account_added")).toBe(false);
  });

  test("a deleted account is named by its last address, or not at all", () => {
    const disabled = entry({ event_type: "user.disabled", actor: { uid: null, email: "gone@example.com" } });
    expect(describeAuditEvent(disabled, ME)).toBe("gone@example.com disabled your account and signed out its sessions.");
    const unknown = entry({ event_type: "user.disabled", actor: { uid: null, email: null } });
    expect(describeAuditEvent(unknown, ME)).toBe("A deleted user disabled your account and signed out its sessions.");
  });

  test("refused sign-ins say why", () => {
    const failed = entry({ event_type: "user.sign_in_failed", actor: null, details: { reason: "wrong_password" } });
    expect(describeAuditEvent(failed, ME)).toBe("A sign-in to your account with a wrong password was refused.");
    expect(describeAuditEvent({ ...failed, details: { reason: "account_disabled" } }, ME)).toBe(
      "A sign-in to your account was refused because the account is disabled.",
    );
  });

  test("account deletions say when, and how they were cancelled", () => {
    const scheduled = entry({
      event_type: "user.account_deletion_scheduled",
      details: { request_id: "r", scheduled_for: Date.UTC(2026, 11, 29, 14, 5), grace_period_days: 14 },
    });
    expect(describeAuditEvent(scheduled, ME)).toBe("You scheduled the deletion of your account on 2026-12-29.");
    const viaSession = entry({ event_type: "user.account_deletion_cancelled", details: { request_id: "r", via: "session" } });
    expect(describeAuditEvent(viaSession, ME)).toBe("You cancelled the scheduled deletion of your account.");
    const viaLink = entry({
      event_type: "user.account_deletion_cancelled",
      actor: null,
      details: { request_id: "r", via: "email_link" },
    });
    expect(describeAuditEvent(viaLink, ME)).toBe("The scheduled deletion of your account was cancelled with the emailed link.");
  });
});

describe("event types", () => {
  test("isAuditEventType and the warning set", () => {
    expect(isAuditEventType("user.signed_in")).toBe(true);
    expect(isAuditEventType("user.nope")).toBe(false);
    expect(isWarningAuditEvent("user.sign_in_failed")).toBe(true);
    expect(isWarningAuditEvent("user.signed_in")).toBe(false);
  });
});
