import { describe, expect, test } from "bun:test";
import { listManifestTargets, manifestTargetExists } from "./package-entries";
import { listPackagesDirectoryWorkspaces, PUBLISHED_PACKAGES } from "./workspace";

test("every package built from packages/ is checked by this workspace", () => {
  const built = listPackagesDirectoryWorkspaces()
    .filter((pkg) => pkg.manifest.scripts?.build)
    .map((pkg) => pkg.name)
    .sort();
  // A new package needs a `"workspace:*"` devDependency in this package.json.
  expect(PUBLISHED_PACKAGES.map((pkg) => pkg.name).sort()).toEqual(built);
});

for (const pkg of PUBLISHED_PACKAGES) {
  describe(pkg.name, () => {
    test('declares "type": "module" (its dist/*.js files are ES modules)', () => {
      expect(pkg.manifest.type).toBe("module");
    });

    test("every main / module / types / bin / exports target exists", () => {
      const missing = listManifestTargets(pkg.manifest)
        .filter(({ target }) => !manifestTargetExists(pkg.dir, target))
        .map(({ field, target }) => `${field}: ${target}`);
      expect(missing).toEqual([]);
    });
  });
}
