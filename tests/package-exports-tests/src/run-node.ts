import { spawnSync } from "node:child_process";
import { WORKSPACE_DIR } from "./workspace";

export interface NodeRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Runs the real `node` binary from the PATH (never Bun, which resolves
 * extensionless specifiers that Node.js refuses). Bare specifiers in
 * `--eval` code resolve from `cwd`, this workspace by default, whose
 * node_modules links the workspace packages under test.
 */
export function runNode(args: string[], cwd: string = WORKSPACE_DIR): NodeRun {
  const result = spawnSync("node", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "" },
    timeout: 60_000,
  });
  if (result.error) {
    throw new Error(
      `Could not run Node.js (is \`node\` on the PATH?): ${result.error.message}`,
    );
  }
  return {
    exitCode: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

/** `null` when the run succeeded, else its exit code and stderr. */
export function describeFailure(run: NodeRun): string | null {
  return run.exitCode === 0
    ? null
    : `node exited with ${run.exitCode}:\n${run.stderr.trim()}`;
}

/** Facts about the `node` binary the tests run. */
export function inspectNodeRuntime(): {
  node: string;
  bun: string | null;
  requireModule: boolean;
} {
  const run = runNode([
    "--print",
    "JSON.stringify({ node: process.versions.node, bun: process.versions.bun ?? null, requireModule: Boolean(process.features.require_module) })",
  ]);
  const failure = describeFailure(run);
  if (failure) throw new Error(failure);
  return JSON.parse(run.stdout) as ReturnType<typeof inspectNodeRuntime>;
}
