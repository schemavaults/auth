/**
 * What one log row contributes to the rollups: the dimensions it is
 * counted under, and the person it involves (only used, in memory, to
 * count distinct people; never stored). Nothing that names a person (an
 * account id, an e-mail address, an IP address, an organization id, a raw
 * user agent, a message or stack trace) leaves these functions except as
 * that in-memory person key. Client-safe.
 */
import { classifyEmailProvider } from "./classify-email-provider";
import { classifyUserAgent } from "./classify-user-agent";
import { normalizeRoute } from "./normalize-route";
import { SUPPRESSED, type RollupDimensions, type RollupLog } from "./rollup-logs";

export interface RolledUpRow {
  dimensions: RollupDimensions;
  /** Who the row involves, or null when it involves nobody. */
  person: string | null;
}

/** The AUDIT_EVENTS columns the rollup reads. */
export interface AuditEventRollupInput {
  audit_event_id: string;
  event_type: string;
  actor_uid: string | null;
  subject_uid: string | null;
  organization_id: string | null;
  client_app_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
  details: unknown;
}

/** The ERRORS columns the rollup reads. */
export interface ServerErrorRollupInput {
  name: string;
  op_name: string | null;
  route: string | null;
  uid: string | null;
}

/** The USER_EMAIL_LOG columns the rollup reads. */
export interface UserEmailLogRollupInput {
  uid: string;
  email_type: string;
  source: string;
  status: string;
  recipient: string;
}

/** The CLIENT_ERRORS columns the rollup reads. */
export interface ClientErrorRollupInput {
  client_app_id: string;
  name: string;
  operation: string | null;
  sdk_name: string | null;
  sdk_version: string | null;
  app_env: string | null;
  user_agent: string | null;
  reported_uid: string | null;
}

export interface RollupInputs {
  audit_events: AuditEventRollupInput;
  server_errors: ServerErrorRollupInput;
  user_email_log: UserEmailLogRollupInput;
  client_errors: ClientErrorRollupInput;
}

/** Longest label kept for a free-form dimension (error names, operations, versions); longer ones are cut. */
export const MAX_LABEL_LENGTH = 120;

/** Enumerated reasons (`wrong_password`), never free text. */
const REASON_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

/** Something shaped like an e-mail address (an npm scope such as `@schemavaults/x` is not). */
const EMAIL_ADDRESS = /[^\s@/]+@[^\s@/]+\.[^\s@/]+/;

function label(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed: string = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, MAX_LABEL_LENGTH);
}

/**
 * A label that may only be a code (an error name, an operation, an app
 * id): anything holding an e-mail address or the spaces of a sentence
 * is not one, and is reported as "other" rather than risk carrying an
 * address or a message.
 */
function codeLabel(value: string | null | undefined): string | null {
  const text: string | null = label(value);
  if (text === null) return null;
  if (text === SUPPRESSED || EMAIL_ADDRESS.test(text) || /\s/.test(text)) return "other";
  return text;
}

function auditEventReason(details: unknown): string | null {
  if (details === null || typeof details !== "object" || Array.isArray(details)) return null;
  const reason: unknown = (details as Record<string, unknown>).reason;
  return typeof reason === "string" && REASON_PATTERN.test(reason) ? reason : null;
}

export function auditEventDimensions(row: AuditEventRollupInput): RolledUpRow {
  const ua = classifyUserAgent(row.user_agent);
  const person: string =
    row.actor_uid !== null
      ? `uid:${row.actor_uid}`
      : row.subject_uid !== null
        ? `uid:${row.subject_uid}`
        : row.ip_address
          ? `ip:${row.ip_address}`
          : `event:${row.audit_event_id}`;
  return {
    dimensions: {
      event_type: codeLabel(row.event_type),
      reason: auditEventReason(row.details),
      client_app_id: codeLabel(row.client_app_id),
      in_organization: row.organization_id !== null,
      browser: ua.browser,
      os: ua.os,
      device: ua.device,
    },
    person,
  };
}

export function serverErrorDimensions(row: ServerErrorRollupInput): RolledUpRow {
  return {
    dimensions: {
      name: codeLabel(row.name),
      op_name: codeLabel(row.op_name),
      route: normalizeRoute(row.route),
    },
    person: row.uid ? `uid:${row.uid}` : null,
  };
}

export function userEmailLogDimensions(row: UserEmailLogRollupInput): RolledUpRow {
  return {
    dimensions: {
      email_type: codeLabel(row.email_type),
      status: codeLabel(row.status),
      source: codeLabel(row.source),
      provider: classifyEmailProvider(row.recipient),
    },
    person: `uid:${row.uid}`,
  };
}

export function clientErrorDimensions(row: ClientErrorRollupInput): RolledUpRow {
  const ua = classifyUserAgent(row.user_agent);
  return {
    dimensions: {
      client_app_id: codeLabel(row.client_app_id),
      name: codeLabel(row.name),
      operation: codeLabel(row.operation),
      sdk_name: codeLabel(row.sdk_name),
      sdk_version: codeLabel(row.sdk_version),
      app_env: codeLabel(row.app_env),
      browser: ua.browser,
      os: ua.os,
    },
    person: row.reported_uid ? `uid:${row.reported_uid}` : null,
  };
}

export const ROW_DIMENSIONS: { readonly [L in RollupLog]: (row: RollupInputs[L]) => RolledUpRow } = {
  audit_events: auditEventDimensions,
  server_errors: serverErrorDimensions,
  user_email_log: userEmailLogDimensions,
  client_errors: clientErrorDimensions,
};
