import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  RepositoryError,
  decodeTextFile,
  normalizeRepositoryPath,
  repositoryNameForGame,
} from "../packages/repository/src/index.js";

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
