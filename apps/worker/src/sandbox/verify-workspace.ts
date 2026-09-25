import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SandboxSession } from "./e2b.js";
import { runCommand } from "./e2b.js";
import { sandboxWorkspace } from "./paths.js";

const VERIFY_TIMEOUT_MS = 120_000;

/** Fail fast before any LLM call if the seeded Three.js tree cannot typecheck. */
export async function assertSandboxWorkspaceReady(
  session: SandboxSession,
): Promise<void> {
  const ws = sandboxWorkspace();
  const checks = [
    `test -f ${ws}/src/main.ts`,
    `test -f ${ws}/package.json`,
    `test -d ${ws}/node_modules/three`,
    `test -d ${ws}/node_modules/@types/three`,
  ];
  for (const cmd of checks) {
    const res = await runCommand(session, cmd, 20_000);
    if (res.exitCode !== 0) {
      throw new Error(
        `Workspace preflight failed (${cmd}): ${(res.stderr || res.stdout).slice(-400)}`,
      );
    }
  }

  const tsc = await runCommand(
    session,
    `cd ${ws} && pnpm exec tsc --noEmit`,
    VERIFY_TIMEOUT_MS,
  );
  if (tsc.exitCode !== 0) {
    throw new Error(
      `Workspace typecheck failed before agent run:\n${(tsc.stderr || tsc.stdout).slice(-800)}`,
    );
  }
}

/** Local dev / tests — same checks on a host directory (no E2B). */
export function assertLocalWorkspaceReady(workspace: string): void {
  for (const rel of [
    "src/main.ts",
    "package.json",
    "node_modules/three",
    "node_modules/@types/three",
  ]) {
    if (!existsSync(join(workspace, rel))) {
      throw new Error(`Local workspace missing ${rel} under ${workspace}`);
    }
  }
  execSync("pnpm exec tsc --noEmit", {
    cwd: workspace,
    stdio: "pipe",
    encoding: "utf8",
  });
}
