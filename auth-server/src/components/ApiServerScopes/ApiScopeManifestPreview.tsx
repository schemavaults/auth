"use client";

import type { FC, ReactElement, ReactNode } from "react";
import type { ApiServerScopeSyncResult } from "@schemavaults/auth-common";
import { Badge } from "@schemavaults/ui";

export interface ApiScopeManifestPreviewProps {
  /** The dry run's result: what importing the manifest would do. */
  result: ApiServerScopeSyncResult;
}

const NOT_FOR_DYNAMIC_CLIENTS = "Not for dynamically registered clients";

/** Whether importing the previewed manifest would change anything. */
export function apiScopeManifestHasChanges(result: ApiServerScopeSyncResult): boolean {
  return result.created.length > 0 || result.updated.length > 0;
}

const Section: FC<{ title: string; testId: string; children: ReactNode }> = ({
  title,
  testId,
  children,
}): ReactElement => (
  <section className="space-y-2" data-testid={testId}>
    <h4 className="text-sm font-medium">{title}</h4>
    {children}
  </section>
);

/**
 * What importing a scope manifest would do, from its dry run: the scopes it
 * creates and updates, those already in line, and those the API server
 * defines that the manifest leaves out (an import never deletes them).
 */
export const ApiScopeManifestPreview: FC<ApiScopeManifestPreviewProps> = ({
  result,
}): ReactElement => {
  const { created, updated, unchanged, not_in_manifest } = result;
  return (
    <div className="space-y-4" data-testid="api-scope-manifest-preview">
      {!apiScopeManifestHasChanges(result) && (
        <p className="text-sm text-muted-foreground" data-testid="api-scope-manifest-no-changes">
          Nothing to import: this API server already defines every scope in
          the manifest as it is written.
        </p>
      )}

      {created.length > 0 && (
        <Section title={`Will be created (${created.length})`} testId="api-scope-manifest-created">
          <ul className="space-y-2">
            {created.map((scope) => (
              <li key={scope.scope} className="rounded-md border p-2" data-scope={scope.scope}>
                <p className="text-sm font-medium font-mono break-all">{scope.scope}</p>
                <p className="text-sm text-muted-foreground break-words">{scope.description}</p>
                {!scope.allow_dynamic_clients && (
                  <Badge variant="secondary" className="mt-1">
                    {NOT_FOR_DYNAMIC_CLIENTS}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {updated.length > 0 && (
        <Section title={`Will be updated (${updated.length})`} testId="api-scope-manifest-updated">
          <ul className="space-y-2">
            {updated.map((scope) => (
              <li key={scope.scope} className="rounded-md border p-2" data-scope={scope.scope}>
                <p className="text-sm font-medium font-mono break-all">{scope.scope}</p>
                {scope.previous.description !== undefined && (
                  <p className="text-sm break-words">
                    <span className="text-muted-foreground line-through">
                      {scope.previous.description}
                    </span>{" "}
                    → {scope.description}
                  </p>
                )}
                {scope.previous.allow_dynamic_clients !== undefined && (
                  <p className="text-sm text-muted-foreground">
                    {scope.allow_dynamic_clients
                      ? "Becomes available to dynamically registered clients"
                      : "No longer available to dynamically registered clients"}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {unchanged.length > 0 && (
        <Section title={`Already up to date (${unchanged.length})`} testId="api-scope-manifest-unchanged">
          <p className="text-sm font-mono text-muted-foreground break-words">
            {unchanged.join(", ")}
          </p>
        </Section>
      )}

      {not_in_manifest.length > 0 && (
        <Section
          title={`Not in the manifest, kept (${not_in_manifest.length})`}
          testId="api-scope-manifest-not-in-manifest"
        >
          <p className="text-sm text-muted-foreground">
            Importing never deletes scopes, since that would drop users&apos;
            consents and app allowances for them. Delete these from the scope
            list once nothing uses them.
          </p>
          <p className="text-sm font-mono text-muted-foreground break-words">
            {not_in_manifest.map((scope) => scope.scope).join(", ")}
          </p>
        </Section>
      )}
    </div>
  );
};

export default ApiScopeManifestPreview;
