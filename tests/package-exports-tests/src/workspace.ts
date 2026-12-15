import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** This test workspace (`tests/package-exports-tests`). */
export const WORKSPACE_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const REPO_ROOT = resolve(WORKSPACE_DIR, "../..");
const PACKAGES_DIR = join(REPO_ROOT, "packages");

/** The value of a package.json `exports` field (or of one of its conditions). */
export type ExportsField =
  | string
  | null
  | ExportsField[]
  | { [key: string]: ExportsField };

export interface PackageManifest {
  name: string;
  private?: boolean;
  type?: string;
  main?: string;
  module?: string;
  types?: string;
  typings?: string;
  bin?: string | Record<string, string>;
  exports?: ExportsField;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export interface WorkspacePackage {
  name: string;
  /** Absolute path of the package directory. */
  dir: string;
  manifest: PackageManifest;
}

export function readManifest(dir: string): PackageManifest {
  return JSON.parse(
    readFileSync(join(dir, "package.json"), "utf8"),
  ) as PackageManifest;
}

/** Every workspace under `packages/`. */
export function listPackagesDirectoryWorkspaces(): WorkspacePackage[] {
  return readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        existsSync(join(PACKAGES_DIR, entry.name, "package.json")),
    )
    .map((entry) => {
      const dir = join(PACKAGES_DIR, entry.name);
      const manifest = readManifest(dir);
      return { name: manifest.name, dir, manifest };
    });
}

/**
 * The packages this workspace checks: the `packages/` workspaces it depends
 * on, which are the ones built into `dist/` and published to the registries.
 * Depending on them also makes `turbo test` build them first (`^build`).
 */
export const PUBLISHED_PACKAGES: WorkspacePackage[] = (() => {
  const own = readManifest(WORKSPACE_DIR);
  const checked = new Set(
    Object.keys({ ...own.dependencies, ...own.devDependencies }),
  );
  return listPackagesDirectoryWorkspaces().filter((pkg) =>
    checked.has(pkg.name),
  );
})();
