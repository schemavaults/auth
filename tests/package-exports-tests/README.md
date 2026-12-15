# @schemavaults/package-exports-tests

Regression tests for [issue #299](https://github.com/schemavaults/auth/issues/299):
the packages we publish must load in plain Node.js, without a bundler. Next.js and
Bun resolve `./foo` to `./foo.js` (or `./foo/index.js`); Node.js does not, so a
`dist/` that leaves out extensions only breaks for consumers outside the monorepo.

Every package under `packages/` runs `tsc-alias` with `resolveFullPaths` (the
`"tsc-alias"` block of its `tsconfig.json`), which rewrites the relative imports
`tsc` emits into full file names. These tests check the built `dist/` of every
published package (each is a `workspace:*` devDependency here, so `turbo test`
builds them first):

- `published-packages.test.ts`: every package with a `build` script is covered,
  declares `"type": "module"`, and every `main` / `module` / `types` / `bin` /
  `exports` target exists.
- `dist-specifiers.test.ts`: every relative import of every `dist/**/*.js` and
  `.d.ts` file names an existing file, extension included, and subpath imports
  of packages without an `exports` map (e.g. `crypto-js/sha256.js`) name files.
- `node-loading.test.ts`: every entry point (each non-wildcard `exports` subpath)
  is loaded with `import()` and, on Node.js >= 20.19 / 22.12, `require()` in a
  fresh `node` process; bins run with `--help`. A few entry points import
  `next/*`, which only resolves inside Next.js; they are listed, with the reason,
  in `ENTRIES_NOT_LOADED_IN_PLAIN_NODE`.
- `workspace-peer-dependencies.test.ts`: a workspace package that another
  package peer-depends on is also one of its `workspace:*` devDependencies.
  Turborepo builds a package's `dependencies` and `devDependencies` before it,
  not its `peerDependencies`, so a peer-only workspace dependency is not built on
  a clean checkout (CI) while everything passes on a machine that already has a
  `dist/`.

```bash
bun run test --filter @schemavaults/package-exports-tests
```

The tests need the real `node` binary on the `PATH` (they fail if only Bun's
`node` shim is there).
