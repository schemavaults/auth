"use client";

import {
  Button,
  Checkbox,
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Textarea,
  useToast,
} from "@schemavaults/ui";
import { useMemo, useState, useTransition, type ReactElement } from "react";

import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useForm,
} from "@schemavaults/ui";
import { useAppEnvironment, useAuth } from "@schemavaults/auth-react-provider";
import { useSWRConfig } from "swr";
import {
  type RequestedResourceOwnership,
  type SchemaVaultsApiServerCreationRequest,
  type SchemaVaultsApiServerDefinition,
  schemaVaultsApiServerDefinitionSchema,
  type SchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import { zodResolver } from "@hookform/resolvers/zod";
import { Server } from "lucide-react";
import { useAuthUiFriendlyName } from "@/components/FriendlyNameProvider";
import { requestedOwnershipToDefinitionFields } from "@/components/CreateAppDialog/requested-ownership-fields";
import { InitialApiServerDomainsFields } from "./InitialApiServerDomainsFields";
import {
  buildInitialApiServerDomains,
  emptyInitialApiServerDomains,
  type InitialApiServerDomainsErrors,
  type InitialApiServerDomainsValue,
} from "./initial-api-server-domains";
import {
  ResourceOwnershipPicker,
  describeRequestedResourceOwnership,
  resourceOwnershipSelectionToRequestedOwnership,
  useResourceOwnershipChoices,
  useResourceOwnershipSelection,
  type CreateResourceOwnershipOptions,
  type ResourceOwnershipSelection,
} from "@/components/ResourceOwnershipPicker";

/** The success toast's reminder that the new domains need verifying. */
function describeUnverifiedDomains(count: number): string {
  return count === 1
    ? "Its domain starts unverified: verify it on the API server's page."
    : `Its ${count} domains start unverified: verify them on the API server's page.`;
}

interface CreateApiServerFormProps {
  clearApiServersCache: (
    mutate: ReturnType<typeof useSWRConfig>["mutate"],
  ) => void;
  /**
   * Which owners the form's "Owner" field offers (the platform for admins,
   * organizations the user administers, the user's own account) and which
   * one it preselects (derived from where the form was opened).
   */
  ownership: CreateResourceOwnershipOptions;
  uuid: () => string;
  onSuccess: () => void;
}

export function CreateApiServerForm({
  clearApiServersCache,
  ownership,
  uuid,
  onSuccess,
}: CreateApiServerFormProps): ReactElement {
  const { toast } = useToast();
  const friendlyName: string = useAuthUiFriendlyName();
  const { choices, currentUserUid } = useResourceOwnershipChoices(ownership);
  const { selection, setSelection } = useResourceOwnershipSelection(
    ownership.defaultOwnership,
    choices,
  );
  const [organizationError, setOrganizationError] = useState<
    string | undefined
  >(undefined);

  const defaultValues: Partial<SchemaVaultsApiServerDefinition> =
    useMemo(() => {
      return {
        api_server_name: "",
        api_server_id: uuid(),
        api_server_description: "",
        public: false,
        created_at: Date.now(),
        hardcoded: false,
      };
    }, [uuid]);

  const form = useForm<SchemaVaultsApiServerDefinition>({
    resolver: zodResolver(schemaVaultsApiServerDefinitionSchema),
    defaultValues,
  });
  const environment: SchemaVaultsAppEnvironment = useAppEnvironment();
  const auth = useAuth();
  const { mutate } = useSWRConfig();
  const [submitting, startSubmitting] = useTransition();
  // Optional domains, created unverified in the same transaction as the
  // API server (see <InitialApiServerDomainsFields />).
  const [domains, setDomains] = useState<InitialApiServerDomainsValue>(() =>
    emptyInitialApiServerDomains(environment),
  );
  const [domainErrors, setDomainErrors] = useState<
    InitialApiServerDomainsErrors | undefined
  >(undefined);

  async function onSubmit(
    values: SchemaVaultsApiServerDefinition,
  ): Promise<void> {
    const requestedOwnership: RequestedResourceOwnership | null = selection
      ? resourceOwnershipSelectionToRequestedOwnership(
          selection,
          currentUserUid,
        )
      : null;
    if (!requestedOwnership) {
      if (selection?.owner_type === "organization") {
        setOrganizationError(
          "Choose the organization that will own this API server.",
        );
        return;
      }
      toast({
        variant: "destructive",
        title: "Choose who will own this API server",
      });
      return;
    }

    const builtDomains = buildInitialApiServerDomains(domains);
    if (!builtDomains.ok) {
      setDomainErrors(builtDomains.errors);
      toast({
        variant: "destructive",
        title: "Check the API server's domains",
      });
      return;
    }
    setDomainErrors(undefined);
    const { initial_domains } = builtDomains;

    if (environment === "development") {
      console.log("Submitting API creation form...");
      toast({
        variant: "default",
        title: "Submitting API creation form...",
      });
    }

    startSubmitting(async () => {
      const requestBody: SchemaVaultsApiServerCreationRequest = {
        ...values,
        // The owner comes from the "Owner" field only.
        ...requestedOwnershipToDefinitionFields(requestedOwnership),
        ...(initial_domains.length > 0 ? { initial_domains } : {}),
      };

      try {
        const authClient = auth.ready ? auth.client.current : undefined;
        if (!authClient) {
          throw new Error("Auth client is not available");
        }
        // The SDK validates the body against the creation request schema.
        await authClient.createApiServer(requestBody);
      } catch (e: unknown) {
        toast({
          variant: "destructive",
          title: "Failed to create new API server",
          description:
            e instanceof Error ? e.message : `Failed to send network request`,
        });
        return;
      }

      const owner: string = describeRequestedResourceOwnership(
        requestedOwnership,
        choices,
        friendlyName,
      );
      toast({
        variant: "default",
        title: "Created new API server successfully",
        description:
          initial_domains.length > 0
            ? `${owner} ${describeUnverifiedDomains(initial_domains.length)}`
            : owner,
      });
      clearApiServersCache(mutate);
      form.reset({ ...defaultValues, api_server_id: uuid() });
      setDomains(emptyInitialApiServerDomains(environment));
      onSuccess();
    });
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit, (e: unknown) => console.error(e))}
        className="flex flex-col justify-start gap-4"
      >
        <DialogHeader>
          <DialogTitle>Create a new API server</DialogTitle>
          <DialogDescription>
            Create a new backend API server which {friendlyName} client
            applications can be authorized to access.
          </DialogDescription>
        </DialogHeader>
        <ResourceOwnershipPicker
          id="create-api-server-owner"
          resourceKind="api-server"
          choices={choices}
          value={selection}
          onValueChange={(next: ResourceOwnershipSelection): void => {
            setSelection(next);
            setOrganizationError(undefined);
          }}
          disabled={submitting}
          organizationError={organizationError}
        />
        <FormField
          control={form.control}
          name="api_server_name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>API Server Name</FormLabel>
              <FormControl>
                <Input
                  placeholder={"My New Resource Server"}
                  {...field}
                  disabled={submitting}
                />
              </FormControl>
              <FormDescription>
                Give a user-friendly name to the new backend API server
                application.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="api_server_id"
          render={({ field }) => (
            <FormItem>
              <FormLabel>API Server ID</FormLabel>
              <FormControl>
                <Input
                  placeholder={"my-new-resource-server"}
                  {...field}
                  disabled={submitting}
                />
              </FormControl>
              <FormDescription>
                A unique identifier for the API server. Must start with a
                lowercase letter or number, and contain only lowercase letters,
                numbers, hyphens, and underscores. Defaults to a randomly
                generated ID.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="api_server_description"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Description</FormLabel>
              <FormControl>
                <Textarea
                  placeholder="This API server provides search functionality to my new app."
                  {...field}
                  disabled={submitting}
                />
              </FormControl>
              <FormDescription>
                Describe what this API server does.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="public"
          render={({ field }) => (
            <FormItem className="flex flex-row gap-2 items-center flex-wrap">
              <FormLabel className="w-full">Public?</FormLabel>
              <FormControl>
                <Checkbox
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  disabled={submitting}
                  onBlur={field.onBlur}
                />
              </FormControl>
              <FormDescription className="w-full">
                Is this API publicly listed to end-users? I.e. can they find it
                without having authorized a connected client application first?
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <InitialApiServerDomainsFields
          value={domains}
          onChange={(next: InitialApiServerDomainsValue): void => {
            setDomains(next);
            // Row errors are index-aligned: drop them once rows change.
            setDomainErrors(undefined);
          }}
          errors={domainErrors}
          disabled={submitting}
        />
        <DialogFooter>
          <Button
            id="submit-create-api-server-form-button"
            type="submit"
            disabled={submitting || !selection}
          >
            <Server className="h-4 w-4 mr-2" />
            Create Server Application
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}

export default CreateApiServerForm;
