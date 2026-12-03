"use client";

import {
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type FC,
  type ReactElement,
} from "react";
import { useRouter } from "next/navigation";
import type { ApiServerId } from "@schemavaults/app-definitions";
import {
  API_SERVER_SCOPES_JSON_SCHEMA_PATH,
  parseApiScopeManifestJson,
  type ApiScopeManifest,
  type ApiScopeManifestIssue,
  type ApiServerScopeSyncResult,
} from "@schemavaults/auth-common";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Textarea,
  useToast,
} from "@schemavaults/ui";
import { useAuth } from "@schemavaults/auth-react-provider";
import type { ISchemaVaultsAuthClient } from "@schemavaults/auth-client-sdk";
import { Eye, FileUp, Upload } from "lucide-react";
import { useAuthServerUrl } from "@/components/AuthServerUrl";
import { ApiScopeManifestPreview, apiScopeManifestHasChanges } from "./ApiScopeManifestPreview";

export interface ImportApiScopeManifestDialogProps {
  api_server_id: ApiServerId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Far above any valid manifest (100 scopes of at most ~400 characters each). */
const MAX_MANIFEST_FILE_BYTES = 256 * 1024;
/** Issues listed before the rest are summarized. */
const MAX_LISTED_ISSUES = 20;
const TEXTAREA_ID = "api-scope-manifest-input";

interface Preview {
  manifest: ApiScopeManifest;
  result: ApiServerScopeSyncResult;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "Failed to send network request";
}

function examplePlaceholder(auth_server_url: string): string {
  return JSON.stringify(
    {
      $schema: new URL(API_SERVER_SCOPES_JSON_SCHEMA_PATH, auth_server_url).toString(),
      scopes: [
        { scope: "notes:read", description: "Read your notes." },
        { scope: "notes:write", description: "Create, edit and delete your notes." },
      ],
    },
    null,
    2,
  );
}

/**
 * Imports a scope manifest into an API server: the person pastes (or
 * loads) an `api-scopes.json` file, previews what it would create and
 * update (a dry run of `PUT /api/apis/{api_server_id}/scopes`), then
 * imports it. The manifest is checked locally first, with the same schema
 * the endpoint applies; its `$schema` may name any auth server deployment.
 */
export const ImportApiScopeManifestDialog: FC<ImportApiScopeManifestDialogProps> = ({
  api_server_id,
  open,
  onOpenChange,
}): ReactElement => {
  const { toast } = useToast();
  const auth = useAuth();
  const router = useRouter();
  const auth_server_url: string = useAuthServerUrl();
  const [busy, startTransition] = useTransition();
  const [text, setText] = useState<string>("");
  const [issues, setIssues] = useState<ApiScopeManifestIssue[]>([]);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  function clearOutcome(): void {
    setIssues([]);
    setRequestError(null);
    setPreview(null);
  }

  function onTextChange(next: string): void {
    setText(next);
    clearOutcome();
  }

  function onDialogOpenChange(next: boolean): void {
    // The pasted text is kept, but a preview may be stale by the next opening.
    if (!next) clearOutcome();
    onOpenChange(next);
  }

  function client(): ISchemaVaultsAuthClient {
    const authClient = auth.ready ? auth.client.current : undefined;
    if (!authClient) {
      throw new Error("Auth client is not available");
    }
    return authClient;
  }

  function onPreview(): void {
    const parsed = parseApiScopeManifestJson(text);
    if (!parsed.success) {
      setPreview(null);
      setRequestError(null);
      setIssues(parsed.issues);
      return;
    }
    clearOutcome();
    startTransition(async () => {
      try {
        const result = await client().syncApiServerScopes(api_server_id, parsed.manifest, {
          dry_run: true,
        });
        setPreview({ manifest: parsed.manifest, result });
      } catch (e: unknown) {
        setRequestError(errorMessage(e));
      }
    });
  }

  function onImport(): void {
    const target = preview;
    if (!target) return;
    startTransition(async () => {
      let result: ApiServerScopeSyncResult;
      try {
        result = await client().syncApiServerScopes(api_server_id, target.manifest);
      } catch (e: unknown) {
        setRequestError(errorMessage(e));
        return;
      }
      toast({
        variant: "default",
        title: "Scope manifest imported",
        description: `${result.created.length} created, ${result.updated.length} updated`,
      });
      setText("");
      clearOutcome();
      onOpenChange(false);
      router.refresh();
    });
  }

  async function onFileChosen(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file: File | undefined = event.target.files?.[0];
    // Lets the same file be chosen again after editing it.
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_MANIFEST_FILE_BYTES) {
      setPreview(null);
      setIssues([{ path: "", message: `${file.name} is too large to be a scope manifest` }]);
      return;
    }
    try {
      onTextChange(await file.text());
    } catch (e: unknown) {
      setIssues([{ path: "", message: `Could not read ${file.name}: ${errorMessage(e)}` }]);
    }
  }

  const canImport: boolean = !busy && preview !== null && apiScopeManifestHasChanges(preview.result);

  return (
    <Dialog open={open} onOpenChange={onDialogOpenChange}>
      <DialogContent
        className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto"
        data-testid="import-api-scope-manifest-dialog"
      >
        <DialogHeader>
          <DialogTitle>Import a scope manifest</DialogTitle>
          <DialogDescription>
            Paste the contents of an <code>api-scopes.json</code> scope
            manifest (the file <code>auth-server-sdk sync-scopes</code> syncs
            from code). Scopes it adds are created and changed descriptions are
            updated; no scope is deleted. A manifest written for another auth
            server deployment is imported as it is.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor={TEXTAREA_ID}>Manifest</Label>
          <Textarea
            id={TEXTAREA_ID}
            data-testid="api-scope-manifest-input"
            className="font-mono text-xs min-h-[220px]"
            spellCheck={false}
            autoComplete="off"
            placeholder={examplePlaceholder(auth_server_url)}
            value={text}
            onChange={(event) => onTextChange(event.target.value)}
            disabled={busy}
          />
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json,application/schema+json"
            className="hidden"
            data-testid="api-scope-manifest-file-input"
            onChange={(event) => void onFileChosen(event)}
          />
        </div>

        {issues.length > 0 && (
          <Alert variant="destructive" data-testid="api-scope-manifest-issues">
            <AlertTitle>This manifest cannot be imported</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4 space-y-1">
                {issues.slice(0, MAX_LISTED_ISSUES).map((issue, index) => (
                  <li key={`${issue.path}-${index}`} data-path={issue.path}>
                    {issue.path && <code className="mr-1">{issue.path}:</code>}
                    {issue.message}
                  </li>
                ))}
              </ul>
              {issues.length > MAX_LISTED_ISSUES && (
                <p className="mt-1">…and {issues.length - MAX_LISTED_ISSUES} more.</p>
              )}
            </AlertDescription>
          </Alert>
        )}

        {requestError && (
          <Alert variant="destructive" data-testid="api-scope-manifest-request-error">
            <AlertTitle>The auth server refused the manifest</AlertTitle>
            <AlertDescription>{requestError}</AlertDescription>
          </Alert>
        )}

        {preview && <ApiScopeManifestPreview result={preview.result} />}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            data-testid="load-api-scope-manifest-file-button"
          >
            <FileUp className="h-4 w-4 mr-2" />
            Load file
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              disabled={busy || text.trim() === ""}
              onClick={onPreview}
              data-testid="preview-api-scope-manifest-button"
            >
              <Eye className="h-4 w-4 mr-2" />
              Preview changes
            </Button>
            <Button
              type="button"
              disabled={!canImport}
              title={preview ? undefined : "Preview the changes first"}
              onClick={onImport}
              data-testid="apply-api-scope-manifest-button"
            >
              <Upload className="h-4 w-4 mr-2" />
              Import
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ImportApiScopeManifestDialog;
