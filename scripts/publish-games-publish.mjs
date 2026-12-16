#!/usr/bin/env node
import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const pkgDir = join(root, "packages/games-publish");

function run(cmd, cwd = root) {
  execSync(cmd, { cwd, stdio: "inherit", env: process.env });
}

try {
  run("npm whoami");
} catch {
  console.error("\nNot logged in to npm. Run: npm login --auth-type=web\n");
  process.exit(1);
}

rmSync(join(pkgDir, "dist"), { recursive: true, force: true });
run("pnpm --filter @agentic-games-studio/publish build");
const otp = process.env.NPM_OTP?.trim();
const otpFlag = otp ? ` --otp=${otp}` : "";
run(`npm publish --access public --no-git-checks${otpFlag}`, pkgDir);
console.log("\nPublished @agentic-games-studio/publish — verify: npm view @agentic-games-studio/publish\n");
