import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { Template } from "e2b";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Extends E2B's official `opencode` template (OpenCode + dev user/permissions)
 * with Flumen Three.js template and AGENTS.md.
 */
export const template = Template({ fileContextPath: repoRoot })
  .fromTemplate("opencode")
  .runCmd(
    "mkdir -p /home/user/workspace /home/user/template/threejs",
  )
  .copy(
    "templates/threejs/package.json",
    "/home/user/template/threejs/package.json",
  )
  .copy(
    "templates/threejs/tsconfig.json",
    "/home/user/template/threejs/tsconfig.json",
  )
  .copy(
    "templates/threejs/vite.config.ts",
    "/home/user/template/threejs/vite.config.ts",
  )
  .copy("templates/threejs/index.html", "/home/user/template/threejs/index.html")
  .copy("templates/threejs/opencode.json", "/home/user/template/threejs/opencode.json")
  .copy("templates/threejs/.opencode", "/home/user/template/threejs/.opencode")
  .copy("templates/threejs/src", "/home/user/template/threejs/src")
  .copy("apps/worker/prompts/builder.md", "/home/user/workspace/AGENTS.md")
  .runCmd("npm install -g pnpm@9.15.0")
  .runCmd("cd /home/user/template/threejs && pnpm install");
