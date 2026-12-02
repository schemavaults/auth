import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, extname, join, resolve, sep } from "node:path";
import ts from "typescript";

/**
 * Every module specifier a file imports, re-exports, `import()`s (including
 * `import("…")` types in declaration files) or `require()`s. Strings and
 * comments that merely look like imports are not reported.
 */
export function collectModuleSpecifiers(source: string): string[] {
  return ts
    .preProcessFile(source, true, true)
    .importedFiles.map((file) => file.fileName);
}

/**
 * Directories of `dist/` that hold files copied verbatim rather than compiled
 * modules: auth-server-sdk ships the codegen templates (TSX sources its CLI
 * writes into resource servers) under `dist/codegen-templates/`.
 */
const VERBATIM_DIST_DIRECTORIES = ["codegen-templates"];

/** The compiled modules (`.js`) and declaration files (`.d.ts`) of `dist/`. */
export function listDistModuleFiles(distDir: string): string[] {
  return readdirSync(distDir, { recursive: true, encoding: "utf8" })
    .filter(
      (path) =>
        (path.endsWith(".js") || path.endsWith(".d.ts")) &&
        !VERBATIM_DIST_DIRECTORIES.some((dir) => path.startsWith(dir + sep)),
    )
    .map((path) => join(distDir, path))
    .sort();
}

export function readModuleSpecifiers(file: string): string[] {
  return collectModuleSpecifiers(readFileSync(file, "utf8"));
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

export function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  );
}

/** Extension of a runtime module → extension of its declaration file. */
const DECLARATION_EXTENSIONS: Record<string, string> = {
  ".js": ".d.ts",
  ".mjs": ".d.mts",
  ".cjs": ".d.cts",
};

/**
 * Why Node.js (or TypeScript with `moduleResolution: "nodenext"`, for a
 * declaration file) cannot resolve a relative specifier of `importer`, or
 * `null` when it can. Node.js never adds an extension or `/index.js` to a
 * relative ESM specifier, so it has to name the file exactly.
 */
export function relativeSpecifierProblem(
  importer: string,
  specifier: string,
): string | null {
  const extension = extname(specifier);
  const declarationExtension = DECLARATION_EXTENSIONS[extension];
  if (!declarationExtension && extension !== ".json") {
    return "has no file extension (Node.js does not add one)";
  }
  const target = resolve(dirname(importer), specifier);
  if (importer.endsWith(".d.ts") && declarationExtension) {
    const declaration = target.slice(0, -extension.length) + declarationExtension;
    return isFile(declaration)
      ? null
      : `has no declaration file at ${declaration}`;
  }
  return isFile(target) ? null : `names ${target}, which is not a file`;
}

/**
 * Packages whose subpaths our modules may import without a file extension
 * although the package has no `exports` map, with the reason it is safe.
 */
export const BUNDLER_RESOLVED_PACKAGES: Record<string, string> = {
  next:
    "next has no exports map, so plain Node.js cannot resolve next/link, " +
    "next/navigation, … at all; the modules importing them only run inside " +
    "Next.js, whose bundler resolves them",
};

export function splitBareSpecifier(specifier: string): {
  packageName: string;
  subpath: string;
} {
  const parts = specifier.split("/");
  const nameLength = specifier.startsWith("@") ? 2 : 1;
  return {
    packageName: parts.slice(0, nameLength).join("/"),
    subpath: parts.slice(nameLength).join("/"),
  };
}

/** The directory of `packageName` as Node.js finds it from `fromDir`. */
function findInstalledPackageDir(
  fromDir: string,
  packageName: string,
): string | null {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", packageName);
    if (isFile(join(candidate, "package.json"))) return candidate;
    if (dirname(dir) === dir) return null;
  }
}

/**
 * Why Node.js cannot resolve a bare `package/subpath` specifier of `importer`,
 * or `null` when it can (or when the specifier names a whole package, a
 * built-in module, or a package with an `exports` map, which Node.js follows).
 * Without an `exports` map, Node.js resolves the subpath as a file path and,
 * from ESM, does not add an extension: `crypto-js/sha256` fails where
 * `crypto-js/sha256.js` loads.
 */
export function bareSubpathSpecifierProblem(
  importer: string,
  specifier: string,
): string | null {
  if (
    isRelativeSpecifier(specifier) ||
    specifier.startsWith("#") ||
    specifier.startsWith("node:") ||
    isBuiltin(specifier)
  ) {
    return null;
  }
  const { packageName, subpath } = splitBareSpecifier(specifier);
  if (!subpath || packageName in BUNDLER_RESOLVED_PACKAGES) return null;
  const packageDir = findInstalledPackageDir(dirname(importer), packageName);
  if (!packageDir) {
    return `imports ${packageName}, which is not installed where Node.js looks for it`;
  }
  const manifest = JSON.parse(
    readFileSync(join(packageDir, "package.json"), "utf8"),
  ) as { exports?: unknown };
  if (manifest.exports !== undefined) return null;
  if (isFile(join(packageDir, subpath))) return null;
  return (
    `names no file of ${packageName}, which has no exports map: ` +
    `Node.js only loads it by its full file name`
  );
}
