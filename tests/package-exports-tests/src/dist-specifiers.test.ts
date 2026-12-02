import { describe, expect, test } from "bun:test";
import { join, relative } from "node:path";
import {
  bareSubpathSpecifierProblem,
  isRelativeSpecifier,
  listDistModuleFiles,
  readModuleSpecifiers,
  relativeSpecifierProblem,
} from "./module-specifiers";
import { PUBLISHED_PACKAGES } from "./workspace";

/**
 * Issue #299: the build used to emit `export * from "./zod-openapi"` and
 * `from "./scopes"` style specifiers, which bundlers and Bun resolve but
 * Node.js refuses (ERR_MODULE_NOT_FOUND / ERR_UNSUPPORTED_DIR_IMPORT). Every
 * package runs `tsc-alias` with `resolveFullPaths` so that dist/ names files.
 */
for (const pkg of PUBLISHED_PACKAGES) {
  describe(pkg.name, () => {
    const distDir = join(pkg.dir, "dist");
    const files = listDistModuleFiles(distDir);
    const imports = files.flatMap((file) =>
      readModuleSpecifiers(file).map((specifier) => ({ file, specifier })),
    );
    const describeProblem = (file: string, specifier: string, problem: string) =>
      `${relative(pkg.dir, file)}: "${specifier}" ${problem}`;

    test("is built (run `bun run build:packages`)", () => {
      expect(files.length).toBeGreaterThan(0);
    });

    test("relative imports in dist/ name existing files, extension included", () => {
      const relativeImports = imports.filter(({ specifier }) =>
        isRelativeSpecifier(specifier),
      );
      const problems = relativeImports.flatMap(({ file, specifier }) => {
        const problem = relativeSpecifierProblem(file, specifier);
        return problem ? [describeProblem(file, specifier, problem)] : [];
      });
      expect(problems).toEqual([]);
    });

    test("subpath imports of packages without an exports map name files", () => {
      const problems = imports.flatMap(({ file, specifier }) => {
        const problem = bareSubpathSpecifierProblem(file, specifier);
        return problem ? [describeProblem(file, specifier, problem)] : [];
      });
      expect(problems).toEqual([]);
    });
  });
}

describe("the specifier checks themselves", () => {
  const authCommon = PUBLISHED_PACKAGES.find(
    (pkg) => pkg.name === "@schemavaults/auth-common",
  );
  if (!authCommon) throw new Error("@schemavaults/auth-common is not checked");
  const distDir = join(authCommon.dir, "dist");
  const importer = join(distDir, "index.js");
  const declarationImporter = join(distDir, "index.d.ts");

  test("refuse relative specifiers without an extension", () => {
    expect(relativeSpecifierProblem(importer, "./pkce/pkce")).toContain(
      "no file extension",
    );
    expect(relativeSpecifierProblem(declarationImporter, "./pkce/pkce")).toContain(
      "no file extension",
    );
  });

  test("refuse directory imports, which Node.js does not resolve to index.js", () => {
    expect(relativeSpecifierProblem(importer, "./scopes")).toContain(
      "no file extension",
    );
    expect(relativeSpecifierProblem(importer, "./scopes/index.js")).toBeNull();
  });

  test("refuse specifiers naming files that do not exist", () => {
    expect(relativeSpecifierProblem(importer, "./does-not-exist.js")).toContain(
      "not a file",
    );
    expect(
      relativeSpecifierProblem(declarationImporter, "./does-not-exist.js"),
    ).toContain("no declaration file");
  });

  test("refuse extensionless subpaths of packages without an exports map", () => {
    expect(bareSubpathSpecifierProblem(importer, "crypto-js/sha256")).toContain(
      "no exports map",
    );
    expect(bareSubpathSpecifierProblem(importer, "crypto-js/sha256.js")).toBeNull();
  });

  test("leave whole packages, built-ins and packages with exports maps to Node.js", () => {
    expect(bareSubpathSpecifierProblem(importer, "crypto-js")).toBeNull();
    expect(bareSubpathSpecifierProblem(importer, "fs/promises")).toBeNull();
    expect(bareSubpathSpecifierProblem(importer, "node:path")).toBeNull();
    expect(bareSubpathSpecifierProblem(importer, "zod/v4")).toBeNull();
  });
});
