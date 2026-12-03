"use client";

import type { ReactElement } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Label,
  RadioGroup,
  RadioGroupItem,
} from "@schemavaults/ui";
import {
  MAX_INITIAL_API_SERVER_DOMAINS,
  type SchemaVaultsAppEnvironment,
  schemaVaultsAppEnvironments,
  isValidSchemaVaultsAppEnvironment,
} from "@schemavaults/app-definitions";
import { ShieldAlert } from "lucide-react";
import { UrlListInput } from "@/components/CreateAppDialog/UrlListInput";
import type {
  InitialApiServerDomainsErrors,
  InitialApiServerDomainsValue,
} from "./initial-api-server-domains";

export interface InitialApiServerDomainsFieldsProps {
  value: InitialApiServerDomainsValue;
  onChange: (next: InitialApiServerDomainsValue) => void;
  errors?: InitialApiServerDomainsErrors;
  disabled?: boolean;
}

/**
 * The create API server form's optional "Domains" section: the base URLs
 * to register with the new API server, in one environment.
 * `POST /api/apis` writes them in the same transaction as the API server.
 * Every domain starts unverified, so the section always states that each
 * one has to be verified on the API server's page once it is created.
 */
export function InitialApiServerDomainsFields({
  value,
  onChange,
  errors,
  disabled = false,
}: InitialApiServerDomainsFieldsProps): ReactElement {
  return (
    <fieldset
      id="create-api-server-domains"
      className="flex flex-col gap-4 rounded-md border p-4"
      disabled={disabled}
    >
      <legend className="px-1 text-sm font-medium">Domains (optional)</legend>
      <p className="text-sm text-muted-foreground">
        The base URLs this API server is reached at. Resource URLs that
        client applications request access tokens for resolve to the API
        server through them. You can add more, or other environments, on
        the API server&apos;s page later.
      </p>

      <div className="flex flex-col gap-2">
        <Label>Environment</Label>
        <RadioGroup
          value={value.environment}
          onValueChange={(next: string): void => {
            if (isValidSchemaVaultsAppEnvironment(next)) {
              onChange({ ...value, environment: next });
            }
          }}
          disabled={disabled}
          className="flex flex-row flex-wrap gap-4"
        >
          {schemaVaultsAppEnvironments.map(
            (env: SchemaVaultsAppEnvironment): ReactElement => {
              const radio_id = `create-api-server-domain-environment-${env}`;
              return (
                <div key={env} className="flex items-center space-x-2">
                  <RadioGroupItem value={env} id={radio_id} />
                  <Label htmlFor={radio_id}>{env}</Label>
                </div>
              );
            },
          )}
        </RadioGroup>
      </div>

      <UrlListInput
        id="create-api-server-domain"
        label="Base URLs"
        description="An http(s) origin such as https://api.example.com, optionally followed by a path (https://example.com/api). No query, fragment or credentials."
        placeholder="https://api.example.com"
        values={value.domains}
        errors={errors}
        onChange={(domains) => onChange({ ...value, domains })}
        addLabel="Add domain"
        max={MAX_INITIAL_API_SERVER_DOMAINS}
        disabled={disabled}
      />

      <Alert variant="warning" id="create-api-server-domain-verification-notice">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>Domain verification is required after creation</AlertTitle>
        <AlertDescription>
          Domains are added unverified. Once the API server is created,
          verify each one on its page by publishing the DNS TXT record shown
          there (hosts DNS cannot verify, such as localhost or IP addresses,
          need a platform administrator). Until then, another API
          server&apos;s verified registration of the same domain takes
          precedence, and once this deployment requires verified domains,
          unverified ones no longer resolve resource URLs to this API server.
        </AlertDescription>
      </Alert>
    </fieldset>
  );
}

export default InitialApiServerDomainsFields;
