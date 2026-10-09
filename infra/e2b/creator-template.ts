import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { Template } from "e2b";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Minimal sandbox for platform creator source builds (@e2b/code-interpreter).
 * Worker uploads sources to /home/user/project and runs install + build there.
 */
export const creatorBuildTemplate = Template({ fileContextPath: repoRoot })
  .fromTemplate("code-interpreter-v1")
  .runCmd("mkdir -p /home/user/project")
  .runCmd("sudo npm install -g pnpm@9.15.0");
