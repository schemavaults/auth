// 00059-service-account-organization-role-member-only.ts
//
// The service account of an organization-owned app joins the organization
// that owns the app as a `member` only (APP_SERVICE_ACCOUNT_ORGANIZATION_ROLES,
// migration 00043, which also allowed `owner`).
//
// Organization roles govern people. A service account is a machine credential:
// whoever holds the app's client secret acts as it, it cannot meet the
// organization's MFA requirement (its membership is virtual, so the
// suspension of members without a factor never reaches it), and it is not
// listed among the organization's members. An `owner` service account was an
// organization owner that the other owners could not see, held by a secret.
// Service accounts get further permissions at a resource server from API
// scopes instead (the app's service-account scope allowance).
//
// Existing `owner` rows become `member` rows: the service account stays in the
// organization, and resource servers that require the owner role stop
// accepting it. `updated_by` is cleared because the server made the change.
// `down` restores the old constraint but cannot tell which rows were owners.

import type { Kysely } from "@schemavaults/dbh";
import { sql } from "@/sql";

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    UPDATE APP_SERVICE_ACCOUNT_ORGANIZATION_ROLES
      SET role = 'member', updated_at = ${Date.now()}, updated_by = NULL
      WHERE role <> 'member';
  `.execute(db);

  await sql`
    ALTER TABLE APP_SERVICE_ACCOUNT_ORGANIZATION_ROLES
      DROP CONSTRAINT IF EXISTS chk_service_account_organization_role;
  `.execute(db);

  await sql`
    ALTER TABLE APP_SERVICE_ACCOUNT_ORGANIZATION_ROLES
      ADD CONSTRAINT chk_service_account_organization_role
        CHECK (role = 'member');
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    ALTER TABLE APP_SERVICE_ACCOUNT_ORGANIZATION_ROLES
      DROP CONSTRAINT IF EXISTS chk_service_account_organization_role;
  `.execute(db);

  await sql`
    ALTER TABLE APP_SERVICE_ACCOUNT_ORGANIZATION_ROLES
      ADD CONSTRAINT chk_service_account_organization_role
        CHECK (role IN ('member', 'owner'));
  `.execute(db);
}
