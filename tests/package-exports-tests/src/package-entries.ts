import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ExportsField, PackageManifest, WorkspacePackage } from "./workspace";

export interface ExportEntry {
  /** The `exports` key, e.g. `"."` or `"./runtime"`. */
  subpath: string;
  /** What a consumer imports, e.g. `@schemavaults/openapi-operations/runtime`. */
  specifier: string;
}

function isSubpathExportsMap(
  exports: ExportsField | undefined,
): exports is Record<string, ExportsField> {
  return (
    typeof exports === "object" &&
    exports !== null &&
    !Array.isArray(exports) &&
    Object.keys(exports).every((key) => key.startsWith("."))
  );
}

/**
 * The entry points consumers can import by name: every non-wildcard subpath of
 * the `exports` map, or the package itself when it has no subpath map.
 */
export function listExportEntries(pkg: WorkspacePackage): ExportEntry[] {
  const { exports } = pkg.manifest;
  const subpaths = isSubpathExportsMap(exports)
    ? Object.keys(exports).filter((subpath) => !subpath.includes("*"))
    : ["."];
  return subpaths.map((subpath) => ({
    subpath,
    specifier: subpath === "." ? pkg.name : `${pkg.name}/${subpath.slice(2)}`,
  }));
}

export interface ManifestTarget {
  /** Where the target is declared, e.g. `exports["./runtime"]["import"]`. */
  field: string;
  /** The path relative to the package directory. */
  target: string;
}

function collectExportTargets(
  value: ExportsField | undefined,
  field: string,
  out: ManifestTarget[],
): void {
  if (typeof value === "string") {
    out.push({ field, target: value });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) =>
      collectExportTargets(item, `${field}[${index}]`, out),
    );
  } else if (value) {
    for (const [key, item] of Object.entries(value)) {
      collectExportTargets(item, `${field}["${key}"]`, out);
    }
  }
}

/** Every file a package.json points consumers (and their tools) at. */
export function listManifestTargets(manifest: PackageManifest): ManifestTarget[] {
  const targets: ManifestTarget[] = [];
  for (const field of ["main", "module", "types", "typings"] as const) {
    const target = manifest[field];
    if (typeof target === "string") targets.push({ field, target });
  }
  if (typeof manifest.bin === "string") {
    targets.push({ field: "bin", target: manifest.bin });
  } else if (manifest.bin) {
    for (const [name, target] of Object.entries(manifest.bin)) {
      targets.push({ field: `bin["${name}"]`, target });
    }
  }
  collectExportTargets(manifest.exports, "exports", targets);
  return targets;
}

/**
 * Whether a manifest target exists: a file, or for a wildcard pattern such as
 * `./dist/*`, the directory the pattern expands in.
 */
export function manifestTargetExists(packageDir: string, target: string): boolean {
  const wildcard = target.indexOf("*");
  if (wildcard !== -1) {
    const directory = resolve(packageDir, target.slice(0, wildcard));
    return existsSync(directory) && statSync(directory).isDirectory();
  }
  const file = resolve(packageDir, target);
  return existsSync(file) && statSync(file).isFile();
}
