import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { GameEngine } from "@flumen/shared";
import { env } from "../env.js";
import {
  hasGameWorkspaceArchive,
  restoreGameWorkspaceToHostDir,
} from "../workspace-archive.js";
import type { SandboxSession } from "./e2b.js";

function localWorkspaceReady(root: string): boolean {
  return (
    existsSync(join(root, "package.json")) &&
    existsSync(join(root, "src/main.ts"))
  );
}

/**
 * Local dev shim when E2B_API_KEY is absent — runs build on host filesystem.
 * Reuses existing workspace when present; otherwise restores archive or copies template.
 */
export async function seedLocalWorkspace(
  gameId: string,
  engine: GameEngine,
): Promise<string> {
  const root = join("/tmp/flumen-workspaces", gameId);
  if (localWorkspaceReady(root)) {
    return root;
  }

  if (await hasGameWorkspaceArchive(gameId)) {
    await restoreGameWorkspaceToHostDir(gameId, root);
    return root;
  }

  if (existsSync(root)) {
    rmSync(root, { recursive: true, force: true });
  }
  mkdirSync(root, { recursive: true });
  const template = join(env.templatesRoot, engine);
  cpSync(template, root, { recursive: true });
  return root;
}

export function localBuild(workspace: string): void {
  execSync("pnpm install && pnpm build", {
    cwd: workspace,
    stdio: "inherit",
    env: process.env,
  });
}

export function localDistPath(workspace: string): string {
  return join(workspace, "dist");
}

export function createMockSession(gameId: string, workspace: string): SandboxSession {
  return {
    sandboxId: `local_${gameId}`,
    sandbox: {
      sandboxId: `local_${gameId}`,
      getHost: () => `http://localhost:5173`,
      files: {
        write: async (path: string, content: string) => {
          const full = path.replace("/workspace/", `${workspace}/`);
          mkdirSync(join(full, ".."), { recursive: true });
          const { writeFileSync } = await import("node:fs");
          writeFileSync(full, content);
        },
        read: async (path: string) =>
          readFileSync(path.replace("/workspace/", `${workspace}/`), "utf8"),
      },
      commands: {
        run: async (cmd: string) => ({
          stdout: execSync(cmd, { cwd: workspace, encoding: "utf8" }),
          stderr: "",
          exitCode: 0,
        }),
      },
      kill: async () => {},
    } as unknown as SandboxSession["sandbox"],
  };
}
