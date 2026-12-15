"use client";

import {
  AccountDetailsCard,
  AppsCard,
  PendingInvitationsCard,
} from "@schemavaults/auth-ui";
import { useRouter } from "next/navigation";
import type { ReactElement } from "react";
import type { PreloadedAppsTableDataWithDomainRefs } from "@schemavaults/auth-ui";
import type {
  OrganizationMembershipRoleDetails,
  UserProfileNames,
} from "@schemavaults/auth-common";
import {
  useAdmin,
  useAppEnvironment,
  useCurrentUserWithRevalidation,
} from "@schemavaults/auth-react-provider";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  cn,
} from "@schemavaults/ui";
import { ScrollText, ShieldCheck, Unplug, UserX } from "lucide-react";
import Link from "next/link";
import PageContainer from "@/components/PageContainer";
import { UserProfileCard } from "@/components/UserProfile";
import uuidSync from "@/lib/uuid/uuidSync";

export interface AuthAccountPageViewProps {
  auth_server_url: string;
  preloaded_authorized_apps_data?: PreloadedAppsTableDataWithDomainRefs;
  preloaded_organization_memberships?: readonly OrganizationMembershipRoleDetails[];
  /**
   * SSR-preloaded profile name fields for the current user, so the
   * profile card renders populated on first paint.
   */
  preloaded_user_profile?: UserProfileNames;
  /**
   * Whether the current user may create new organizations (false when the
   * `admin_only_organization_creation` server setting is enabled and the
   * user is not an admin). Hides the "Create Organization" button when false.
   */
  can_create_organization?: boolean;
}

export default function AccountPageView({
  auth_server_url,
  preloaded_authorized_apps_data,
  preloaded_organization_memberships,
  preloaded_user_profile,
  can_create_organization,
}: AuthAccountPageViewProps): ReactElement {
  const router = useRouter();
  const environment = useAppEnvironment();
  const admin: boolean = useAdmin();
  const user = useCurrentUserWithRevalidation();

  const cardsClassName = "grow";

  return (
    <PageContainer>
      <AccountDetailsCard
        auth_server_url={auth_server_url}
        Link={Link}
        redirect={async (url: string): Promise<void> => {
          if (url.startsWith("https://")) {
            window.location.href = url;
            return;
          } else if (
            url.startsWith("http://") &&
            environment !== "development" &&
            environment !== "test"
          ) {
            // not an appropriate environment to use insecure transport
            console.error(
              "Inappropriate environment to use insecure transport",
            );
            throw new Error("Cannot redirect to http:// url");
          }
          router.push(url);
          return;
        }}
        cardClassName={cardsClassName}
        isAuthServerAccountPage
        isAdmin={admin}
        user={user}
        appEnvironment={environment}
        preloaded_memberships={preloaded_organization_memberships}
        canCreateOrganization={can_create_organization}
      />
      <UserProfileCard
        className={cardsClassName}
        preloaded_profile={preloaded_user_profile}
      />
      <Card className={cardsClassName}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-muted-foreground" />
            Multi-Factor Authentication
          </CardTitle>
          <CardDescription>
            Manage your authenticator app and passkeys on the dedicated security
            page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Add a second factor — an authenticator app or a passkey — to protect
            your account at sign-in.
          </p>
        </CardContent>
        <CardFooter>
          <Button asChild className="flex flex-row gap-2 flex-nowrap">
            <Link href="/mfa">
              <ShieldCheck className="h-4 w-4" />
              Manage MFA
            </Link>
          </Button>
        </CardFooter>
      </Card>
      <Card className={cardsClassName}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Unplug className="h-5 w-5 text-muted-foreground" />
            Third-party access
          </CardTitle>
          <CardDescription>
            See which applications can access your account and what they can
            do.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Withdraw single permissions, or remove an application&apos;s access
            entirely.
          </p>
        </CardContent>
        <CardFooter>
          <Button asChild className="flex flex-row gap-2 flex-nowrap">
            <Link href="/account/connected-apps" data-testid="manage-connected-apps-link">
              <Unplug className="h-4 w-4" />
              Manage access
            </Link>
          </Button>
        </CardFooter>
      </Card>
      <Card className={cardsClassName}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScrollText className="h-5 w-5 text-muted-foreground" />
            Audit log
          </CardTitle>
          <CardDescription>
            Review the sign-ins and security changes recorded for your
            account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Sign-ins and refused attempts, password and MFA changes, and the
            applications you authorized.
          </p>
        </CardContent>
        <CardFooter>
          <Button asChild className="flex flex-row gap-2 flex-nowrap">
            <Link href="/account/audit-log" data-testid="view-account-audit-log-link">
              <ScrollText className="h-4 w-4" />
              View audit log
            </Link>
          </Button>
        </CardFooter>
      </Card>
      <PendingInvitationsCard cardClassName={cardsClassName} />
      <AppsCard
        cardTitle="Authorized Applications"
        cardClassName={cardsClassName}
        queryType="authorized"
        preloaded={preloaded_authorized_apps_data}
        uuid={uuidSync}
      />
      {user?.service_account !== true && (
        <Card className={cn(cardsClassName, "border-destructive/50")}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <UserX className="h-5 w-5" />
              Delete account
            </CardTitle>
            <CardDescription>
              Schedule the deletion of your account. You can change your mind
              until the end of the grace period.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              See what gets deleted and whether anything has to be done first,
              such as handing over organizations you own.
            </p>
          </CardContent>
          <CardFooter>
            <Button asChild variant="destructive" className="flex flex-row gap-2 flex-nowrap">
              <Link href="/account/deletion" data-testid="manage-account-deletion-link">
                <UserX className="h-4 w-4" />
                Delete account
              </Link>
            </Button>
          </CardFooter>
        </Card>
      )}
    </PageContainer>
  );
}
