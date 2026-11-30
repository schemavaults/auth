"use client";

import type { ReactElement } from "react";
import { Badge } from "@schemavaults/ui";
import { Loader2 } from "lucide-react";
import { useAppEnvironment, useAuth } from "@schemavaults/auth-react-provider";
import type { SchemaVaultsAppEnvironment } from "@schemavaults/app-definitions";
import { WrappableUrl } from "@/lib/WrappableUrl";
import { useAppCallbackUrls } from "./useAppCallbackUrls";

export interface AppCallbackUrlsListProps {
  app_id: string;
  /**
   * Hardcoded apps (the auth server's own app) have no callback URLs:
   * their sign-in never redirects a code, so they accept no redirect_uri.
   */
  hardcoded: boolean;
}

const NO_CALLBACK_URLS_HINT =
  "Without a callback URL in an environment, a public client cannot sign users in there, and a confidential client accepts any path on its domains.";

/**
 * The "Callback URLs" cell of the apps table: the app's registered
 * callback URLs, each tagged with its environment (the deployment's own
 * environment listed first), loaded asynchronously per row.
 */
export function AppCallbackUrlsList({
  app_id,
  hardcoded,
}: AppCallbackUrlsListProps): ReactElement {
  if (hardcoded) {
    return (
      <span
        className="text-muted-foreground font-light"
        title="The auth server's own sign-in never redirects an authorization code, so it accepts no redirect_uri"
      >
        Built-in (no redirects)
      </span>
    );
  }
  return <RegisteredCallbackUrls app_id={app_id} />;
}

function RegisteredCallbackUrls({ app_id }: { app_id: string }): ReactElement {
  const auth = useAuth();
  const environment: SchemaVaultsAppEnvironment = useAppEnvironment();
  const { data, error, isLoading } = useAppCallbackUrls({
    app_id,
    authClient: (auth.ready ? auth.client.current : undefined) ?? undefined,
  });

  if (isLoading && !data) {
    return (
      <Loader2
        className="h-4 w-4 animate-spin text-muted-foreground"
        aria-label="Loading callback URLs"
      />
    );
  }
  if (error || !data) {
    return (
      <span className="text-muted-foreground" title={error?.message}>
        ?
      </span>
    );
  }
  if (data.length === 0) {
    return (
      <span
        className="text-muted-foreground font-light"
        title={NO_CALLBACK_URLS_HINT}
      >
        No callback URLs
      </span>
    );
  }

  // The deployment's own environment first, otherwise in registration order.
  const sorted = [...data].sort(
    (a, b) =>
      Number(b.environment === environment) -
      Number(a.environment === environment),
  );
  // The minimum width keeps the column from collapsing on narrow screens
  // (an auto-sized table column shrinks to its content's narrowest width);
  // each URL wraps at its slashes and dots with its badge flowing after it.
  return (
    <ul className="flex min-w-[14rem] flex-col gap-1.5">
      {sorted.map((ref) => (
        <li key={ref.app_callback_url_ref_id}>
          <WrappableUrl url={ref.callback_url} className="text-foreground" />{" "}
          <Badge
            variant={ref.environment === environment ? "secondary" : "outline"}
            className="whitespace-nowrap align-middle font-normal"
          >
            {ref.environment}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

export default AppCallbackUrlsList;
