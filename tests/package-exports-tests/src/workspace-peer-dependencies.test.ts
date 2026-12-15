import { describe, expect, test } from "bun:test";
import { listPackagesDirectoryWorkspaces } from "./workspace";

// Turborepo runs a package's `^build` dependencies (the workspace packages it
// depends on) before its own build, typecheck and test. It follows
// `dependencies` and `devDependencies` only, not `peerDependencies`: a
// workspace package that is nothing but a peer dependency is not built first,
// so on a machine without a `dist/` from an earlier build (CI) the dependent
// package cannot resolve it. A workspace peer dependency is therefore also a
// `"workspace:*"` devDependency.
const workspaces = listPackagesDirectoryWorkspaces();
const workspaceNames = new Set(workspaces.map((pkg) => pkg.name));

describe("workspace packages that are peer dependencies are built first", () => {
  for (const pkg of workspaces) {
    const workspacePeers = Object.keys(pkg.manifest.peerDependencies ?? {}).filter((name) =>
      workspaceNames.has(name),
    );
    if (workspacePeers.length === 0) continue;

    test(`${pkg.name} also lists its workspace peer dependencies as devDependencies`, () => {
      const buildDependencies = { ...pkg.manifest.dependencies, ...pkg.manifest.devDependencies };
      const peerOnly = workspacePeers.filter((name) => !(name in buildDependencies));
      expect(peerOnly).toEqual([]);
    });
  }
});
