"use client";

import { useState, useTransition, type FC, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { AppId } from "@schemavaults/app-definitions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Switch,
  useToast,
} from "@schemavaults/ui";
import { useAuth } from "@schemavaults/auth-react-provider";
import { LocalDateTime } from "@schemavaults/auth-ui";
import { Bot, Building2, Save, Trash2 } from "lucide-react";
import type { ServiceAccountOrganizationMembershipSummary } from "@/lib/ownership/service-account-organization-membership";

interface OrganizationMembershipFormProps {
  organization_id: string;
  /** Whether the service account is a member, as saved. */
  saved_member: boolean;
  busy: boolean;
  onSave: (member: boolean) => void;
}

/**
 * Membership switch of the service account in the owning organization.
 * Flipping it only changes the selection: nothing is sent until "Save".
 * The card keys it on the saved state, so the selection resets whenever
 * the saved state changes. A service account is only ever a `member`.
 */
const OrganizationMembershipForm: FC<OrganizationMembershipFormProps> = ({
  organization_id,
  saved_member,
  busy,
  onSave,
}): ReactElement => {
  const [member, setMember] = useState<boolean>(saved_member);

  return (
    <div className="flex flex-row flex-wrap items-center gap-3">
      <Switch
        id="service-account-organization-membership-switch"
        checked={member}
        onCheckedChange={(checked) => setMember(checked === true)}
        disabled={busy}
        data-testid="service-account-organization-membership-switch"
      />
      <Label htmlFor="service-account-organization-membership-switch">
        Member of {organization_id}
      </Label>
      <Button
        disabled={busy || member === saved_member}
        onClick={() => onSave(member)}
        data-testid="service-account-organization-membership-save"
      >
        <Save className="h-4 w-4 mr-2" />
        Save
      </Button>
    </div>
  );
};

export interface AppServiceAccountCardProps {
  app_id: AppId;
  /** Null until the first client_credentials grant or explicit creation. */
  service_account: {
    uid: string;
    email: string;
    created_at: number;
    disabled: boolean;
  } | null;
  /**
   * Whether the service account is a member of the organization that owns
   * the app (only organization-owned apps offer the setting).
   */
  organization_membership: ServiceAccountOrganizationMembershipSummary;
  /** Whether the app is a confidential client (may use the grant). */
  has_client_secret: boolean;
  /**
   * Whether the app was registered dynamically (RFC 7591): such clients
   * cannot use the grant, so no service account can be created for them
   * (one created before that rule can still be removed).
   */
  dynamically_registered?: boolean;
  /** Whether the viewer may create/remove the service account. */
  canManage: boolean;
}

/**
 * Management card for a client application's service account: the
 * machine identity that access tokens obtained through the OAuth2
 * client_credentials grant are issued to. The grant is only available
 * to confidential clients, so the card points at the client secret card
 * when the app has none, and never to dynamically registered clients, so
 * the card offers no creation for them. For an organization-owned app,
 * once the service account exists, the card also makes it a member of
 * that organization (service accounts cannot accept invitations), so
 * resource servers that require organization membership accept its
 * tokens.
 */
export const AppServiceAccountCard: FC<AppServiceAccountCardProps> = ({
  app_id,
  service_account,
  organization_membership,
  has_client_secret,
  dynamically_registered = false,
  canManage,
}): ReactElement => {
  const { toast } = useToast();
  const auth = useAuth();
  const router = useRouter();
  const [busy, startTransition] = useTransition();

  function runMutation(action: "create" | "remove"): void {
    startTransition(async () => {
      try {
        const authClient = auth.ready ? auth.client.current : undefined;
        if (!authClient) {
          throw new Error("Auth client is not available");
        }
        if (action === "create") {
          const result =
            await authClient.createClientApplicationServiceAccount(app_id);
          toast({
            variant: "default",
            title: result.created
              ? "Service account created"
              : "Service account already exists",
            description: result.message,
          });
        } else {
          await authClient.deleteClientApplicationServiceAccount(app_id);
          toast({
            variant: "default",
            title: "Service account removed",
            description:
              "The next client credentials grant will create a new one.",
          });
        }
        router.refresh();
      } catch (e: unknown) {
        toast({
          variant: "destructive",
          title:
            action === "create"
              ? "Failed to create service account"
              : "Failed to remove service account",
          description:
            e instanceof Error ? e.message : "Failed to send network request",
        });
      }
    });
  }

  const saved_member: boolean = organization_membership.role !== null;

  function saveOrganizationMembership(member: boolean): void {
    if (member === saved_member) {
      return;
    }
    startTransition(async () => {
      try {
        const authClient = auth.ready ? auth.client.current : undefined;
        if (!authClient) {
          throw new Error("Auth client is not available");
        }
        const result = member
          ? await authClient.setClientApplicationServiceAccountOrganizationMembership(
              app_id,
              "member",
            )
          : await authClient.deleteClientApplicationServiceAccountOrganizationMembership(
              app_id,
            );
        toast({
          variant: "default",
          title: "Organization membership updated",
          description: result.message,
        });
        router.refresh();
      } catch (e: unknown) {
        toast({
          variant: "destructive",
          title: "Failed to update organization membership",
          description:
            e instanceof Error ? e.message : "Failed to send network request",
        });
      }
    });
  }

  const organization_id: string | null = organization_membership.organization_id;

  return (
    <Card data-testid="app-service-account-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="h-5 w-5" />
          Service Account
        </CardTitle>
        <CardDescription>
          Machine-to-machine access tokens obtained with the OAuth2 client
          credentials grant (<code>grant_type=client_credentials</code>) are
          issued to this app&apos;s service account instead of a user.
          {dynamically_registered
            ? " The grant is not available to dynamically registered clients, so no service account can be created for this app."
            : !has_client_secret &&
              " The grant requires a confidential client: generate a client secret first."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {service_account ? (
          <div className="space-y-1 text-sm">
            <div className="flex flex-row flex-wrap gap-2">
              <span className="font-medium">Subject (uid):</span>
              <code
                className="break-all rounded bg-muted px-1 text-xs"
                data-testid="service-account-uid"
              >
                {service_account.uid}
              </code>
            </div>
            <div className="flex flex-row flex-wrap gap-2">
              <span className="font-medium">Email:</span>
              <span
                className="text-muted-foreground break-all"
                data-testid="service-account-email"
              >
                {service_account.email}
              </span>
            </div>
            <div className="flex flex-row gap-2">
              <span className="font-medium">Created:</span>
              <LocalDateTime
                value={service_account.created_at}
                showSeconds={false}
                className="text-muted-foreground"
              />
            </div>
            {service_account.disabled && (
              <p className="text-destructive">
                This service account is disabled: client credentials grants
                are refused.
              </p>
            )}
          </div>
        ) : dynamically_registered ? null : (
          <p className="text-sm text-muted-foreground">
            No service account yet. One is created automatically by the first
            successful client credentials grant, or create it now to grant its
            id permissions ahead of time.
          </p>
        )}

        {canManage && (service_account || !dynamically_registered) && (
          <div className="flex flex-row flex-wrap gap-2">
            {!service_account ? (
              <Button disabled={busy} onClick={() => runMutation("create")}>
                <Bot className="h-4 w-4 mr-2" />
                Create service account
              </Button>
            ) : (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" disabled={busy}>
                    <Trash2 className="h-4 w-4 mr-2" />
                    Remove service account
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Remove service account?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The service account and its token records will be
                      deleted. Access tokens already issued to it remain valid
                      until they expire. The next client credentials grant
                      creates a new service account with a different id, so
                      any permissions granted to the current id on resource
                      servers will no longer apply.
                      {organization_membership.role &&
                        organization_id !== null &&
                        ` Its membership of ${organization_id} is removed as well.`}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={busy}
                      onClick={() => runMutation("remove")}
                    >
                      Remove service account
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        )}

        {service_account && organization_membership.available && organization_id !== null && (
          <div
            className="space-y-2 border-t pt-4 text-sm"
            data-testid="service-account-organization-membership"
          >
            <div className="flex items-center gap-2 font-medium">
              <Building2 className="h-4 w-4" />
              Organization membership
            </div>
            <p
              className="text-muted-foreground"
              data-testid="service-account-organization-membership-status"
            >
              {saved_member ? (
                <>
                  The service account is a{" "}
                  <span className="font-medium text-foreground">member</span>{" "}
                  of{" "}
                  <Link href={`/orgs/${organization_id}`} className="text-primary hover:underline">
                    {organization_id}
                  </Link>
                  , the organization that owns this app: resource servers
                  that require membership of the organization accept its
                  client credentials tokens.
                </>
              ) : (
                <>
                  The service account is not a member of{" "}
                  <Link href={`/orgs/${organization_id}`} className="text-primary hover:underline">
                    {organization_id}
                  </Link>
                  , the organization that owns this app. Service accounts
                  cannot accept invitations: add it here so resource servers
                  that require membership of the organization accept its
                  client credentials tokens.
                </>
              )}
            </p>
            <p
              className="text-xs text-muted-foreground"
              data-testid="service-account-organization-membership-member-only"
            >
              A service account joins as a member only: organization roles
              such as owner are for people. To let it do more at a resource
              server, grant it that API server&apos;s scopes.
            </p>
            {canManage && (
              <OrganizationMembershipForm
                key={String(saved_member)}
                organization_id={organization_id}
                saved_member={saved_member}
                busy={busy}
                onSave={saveOrganizationMembership}
              />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default AppServiceAccountCard;
