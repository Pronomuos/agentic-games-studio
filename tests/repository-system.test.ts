import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { link, lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  RepositoryError,
  GitWorkspace,
  decodeTextFile,
  isUnsafeWorkspaceEntry,
  normalizeRepositoryPath,
  repositoryNameForGame,
} from "../packages/repository/src/index.js";

const execFileAsync = promisify(execFile);

const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");

test("repository names and readable paths are deterministic and traversal-safe", () => {
  assert.equal(repositoryNameForGame("GAME_Ab C"), "game-game_ab-c");
  assert.equal(normalizeRepositoryPath("./src/main.ts"), "src/main.ts");
  for (const path of ["../secret", "/etc/passwd", "C:\\secret", "bad\nname", ".git/config", ".env.local", "dist/app.js"]) {
    assert.throws(
      () => normalizeRepositoryPath(path),
      (error) => error instanceof RepositoryError && error.code === "forbidden_path",
    );
  }
});

test("repository reads only bounded UTF-8 text", () => {
  assert.deepEqual(decodeTextFile(Buffer.from("привет").toString("base64")), {
    text: "привет",
    size: 12,
  });
  assert.throws(
    () => decodeTextFile(Buffer.from([0, 1]).toString("base64")),
    (error) => error instanceof RepositoryError && error.code === "binary_file",
  );
  assert.throws(
    () => decodeTextFile(Buffer.alloc(10).toString("base64"), 5),
    (error) => error instanceof RepositoryError && error.code === "file_too_large",
  );
});

test("repository migration stores provider state and run commits", () => {
  const migration = readFileSync(
    join(repoRoot, "packages/db/drizzle/0006_game_repositories.sql"),
    "utf8",
  );
  assert.match(migration, /CREATE TABLE "game_repositories"/);
  assert.match(migration, /ADD COLUMN "base_commit"/);
  assert.match(migration, /ADD COLUMN "result_commit"/);
  assert.match(migration, /ADD COLUMN "target_commit"/);
});

test("production Forgejo is internal and hardened", () => {
  const compose = readFileSync(join(repoRoot, "infra/docker-compose.prod.yml"), "utf8");
  const forgejo = compose.slice(compose.indexOf("  forgejo:\n"), compose.indexOf("\n  api:\n"));
  assert.match(forgejo, /codeberg\.org\/forgejo\/forgejo:15/);
  assert.match(forgejo, /DISABLE_REGISTRATION: "true"/);
  assert.match(forgejo, /ENABLE_PUSH_CREATE_USER: "false"/);
  assert.match(forgejo, /FORGEJO__actions__ENABLED: "false"/);
  assert.doesNotMatch(forgejo, /ports:/);
  assert.match(forgejo, /networks: \[backend\]/);
  const chatAgent = compose.slice(
    compose.indexOf("  chat-agent:\n"),
    compose.indexOf("\n  multiplayer:\n"),
  );
  assert.match(chatAgent, /FORGEJO_WRITE_TOKEN: ""/);
});

test("Builder sends no Git metadata or Forgejo credentials into E2B", () => {
  const workspace = readFileSync(
    join(repoRoot, "apps/worker/src/storage/workspace.ts"),
    "utf8",
  );
  assert.match(workspace, /--exclude=\.git/);
  assert.doesNotMatch(workspace, /FORGEJO_WRITE_TOKEN/);
  const runner = readFileSync(join(repoRoot, "apps/worker/src/agent/run.ts"), "utf8");
  assert.match(runner, /restoreHostWorkspaceToSandbox/);
  assert.doesNotMatch(runner, /forgejoWriteToken/);
});

test("trusted Git client can authenticate with its scoped extraHeader", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-repository-test-"));
  try {
    const remote = join(root, "forgejo", "flumen-games", "game-test.git");
    const source = join(root, "source");
    await mkdir(remote, { recursive: true });
    await mkdir(source, { recursive: true });
    await execFileAsync("git", ["init", "--bare", remote]);
    await writeFile(join(source, "index.html"), "<!doctype html><title>game</title>\n");

    const workspace = new GitWorkspace({
      baseUrl: `file://${join(root, "forgejo")}`,
      owner: "flumen-games",
      token: "test-token",
      username: "flumen-worker",
      authorName: "Flumen Builder",
      authorEmail: "builder@flumen.test",
    });
    const commit = await workspace.initialize(
      { owner: "flumen-games", name: "game-test", defaultBranch: "main" },
      source,
    );

    assert.match(commit, /^[0-9a-f]{40}$/);
    const { stdout } = await execFileAsync("git", ["--git-dir", remote, "rev-parse", "refs/heads/main"]);
    assert.equal(stdout.trim(), commit);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Builder accepts directories but rejects hard-linked files returned from E2B", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-workspace-test-"));
  try {
    const source = join(root, "src");
    const file = join(source, "main.ts");
    const hardLink = join(source, "linked.ts");
    await mkdir(source, { recursive: true });
    assert.equal(isUnsafeWorkspaceEntry(await lstat(source)), false);
    await writeFile(file, "export const score = 0;\n");
    assert.equal(isUnsafeWorkspaceEntry(await lstat(file)), false);
    await link(file, hardLink);
    assert.equal(isUnsafeWorkspaceEntry(await lstat(file)), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
