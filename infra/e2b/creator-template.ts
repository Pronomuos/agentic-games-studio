import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { Template } from "e2b";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Minimal sandbox for platform creator source builds (@e2b/code-interpreter).
 * Worker uploads sources to /home/user/project and runs install + build there.
 */
export const creatorBuildTemplate = Template({ fileContextPath: repoRoot })
  .fromImage("node:24-bookworm")
  .setUser("root")
  .runCmd("id user >/dev/null 2>&1 || useradd -m -s /bin/bash user")
  .runCmd("apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*")
  .runCmd("mkdir -p /home/user/project && chown -R user:user /home/user")
  .runCmd("npm install -g pnpm@9.15.0")
  .setUser("user");
