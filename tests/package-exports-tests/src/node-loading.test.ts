import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { listExportEntries } from "./package-entries";
import { describeFailure, inspectNodeRuntime, runNode } from "./run-node";
import { PUBLISHED_PACKAGES } from "./workspace";

/**
 * Entry points that cannot be loaded by plain Node.js on purpose, and why. The
 * static checks of dist-specifiers.test.ts still cover their own imports.
 */
const ENTRIES_NOT_LOADED_IN_PLAIN_NODE: Record<string, string> = {
  "@schemavaults/auth-server-sdk/cli":
    "runs the CLI (codegen into the working directory) when loaded; its bin is checked below",
  "@schemavaults/auth-react-provider":
    "imports next/navigation, which only resolves inside Next.js",
  "@schemavaults/auth-ui":
    "imports next/link (only resolves inside Next.js) and @schemavaults/ui",
  "@schemavaults/openapi-docs-ui":
    "imports next/link, which only resolves inside Next.js",
  "@schemavaults/openapi-docs-ui/nextjs":
    "imports next/navigation, which only resolves inside Next.js",
};

const runtime = inspectNodeRuntime();
const entries = PUBLISHED_PACKAGES.flatMap(listExportEntries);

test("runs the real Node.js, not Bun's node shim", () => {
  expect(runtime.bun).toBeNull();
});

test("every entry left out of the Node.js checks is a published entry point", () => {
  const specifiers = new Set(entries.map((entry) => entry.specifier));
  const unknown = Object.keys(ENTRIES_NOT_LOADED_IN_PLAIN_NODE).filter(
    (specifier) => !specifiers.has(specifier),
  );
  expect(unknown).toEqual([]);
});

/**
 * Issue #299: `await import("@schemavaults/openapi-operations")` failed in
 * Node.js with ERR_MODULE_NOT_FOUND on dist/zod-openapi. Each entry point is
 * loaded in a fresh `node` process, as a consumer without a bundler would.
 */
for (const pkg of PUBLISHED_PACKAGES) {
  describe(pkg.name, () => {
    for (const { specifier } of listExportEntries(pkg)) {
      const reason = ENTRIES_NOT_LOADED_IN_PLAIN_NODE[specifier];
      if (reason) {
        test.skip(`${specifier}: ${reason}`, () => {});
        continue;
      }

      test(`import("${specifier}") loads in Node.js ${runtime.node}`, () => {
        const run = runNode([
          "--input-type=module",
          "--eval",
          `await import(${JSON.stringify(specifier)});`,
        ]);
        expect(describeFailure(run)).toBeNull();
      });

      // require() of an ES module needs Node.js >= 20.19 / 22.12.
      test.skipIf(!runtime.requireModule)(
        `require("${specifier}") loads in Node.js ${runtime.node}`,
        () => {
          const run = runNode([
            "--input-type=commonjs",
            "--eval",
            `require(${JSON.stringify(specifier)});`,
          ]);
          expect(describeFailure(run)).toBeNull();
        },
      );
    }

    const bin = pkg.manifest.bin;
    const bins = typeof bin === "string" ? { [pkg.name]: bin } : (bin ?? {});
    for (const [name, path] of Object.entries(bins)) {
      test(`the ${name} bin runs in Node.js (--help)`, () => {
        const run = runNode([resolve(pkg.dir, path), "--help"]);
        expect(describeFailure(run)).toBeNull();
      });
    }
  });
}
