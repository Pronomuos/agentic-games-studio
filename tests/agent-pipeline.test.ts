import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildOpenCodePromptPayload } from "../apps/worker/src/opencode/prompt.js";

const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");
const templateDir = join(repoRoot, "templates/threejs");

test("Three.js template typechecks and builds (no LLM)", { timeout: 180_000 }, () => {
  execFileSync(join(templateDir, "node_modules/.bin/tsc"), ["--noEmit"], {
    cwd: templateDir,
    stdio: "pipe",
  });
  execFileSync(join(templateDir, "node_modules/.bin/vite"), ["build"], {
    cwd: templateDir,
    stdio: "pipe",
  });
  assert.ok(existsSync(join(templateDir, "dist", "index.html")));
});

test("OpenCode message payload is user text only (rules live in AGENTS.md)", () => {
  const payload = buildOpenCodePromptPayload("игра про коровку");
  assert.equal(payload.system, undefined);
  assert.equal(payload.parts[0]?.type, "text");
  assert.equal(payload.parts[0]?.text, "игра про коровку");
});

test("Three.js template includes @types/three for tsc build", () => {
  const pkg = JSON.parse(
    execSync("cat package.json", { cwd: templateDir, encoding: "utf8" }),
  ) as { devDependencies?: Record<string, string> };
  assert.ok(pkg.devDependencies?.["@types/three"]);
});
