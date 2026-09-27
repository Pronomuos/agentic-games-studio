import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ForgejoClient, GitWorkspace, RepositoryError } from "../packages/repository/src/index.js";

const enabled = Boolean(process.env.FORGEJO_TEST_URL && process.env.FORGEJO_TEST_TOKEN);

test("real Forgejo provisioning, linear pushes, reads, conflict and rollback", {
  skip: !enabled,
  timeout: 120_000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), "flumen-forgejo-test-"));
  const gameId = `integration-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const config = {
    baseUrl: process.env.FORGEJO_TEST_URL!,
    owner: process.env.FORGEJO_TEST_OWNER ?? "flumen-games",
    token: process.env.FORGEJO_TEST_TOKEN!,
    username: process.env.FORGEJO_TEST_USER ?? "flumen-worker",
    authorName: "Flumen Integration Test",
    authorEmail: "integration@flumen.internal",
  };
  const client = new ForgejoClient(config);
  const git = new GitWorkspace(config);
  const repository = await client.ensureRepository(gameId);
  try {
    const source = join(root, "source");
    mkdirSync(source);
    writeFileSync(join(source, "game.txt"), "initial\n");
    const initial = await git.initialize(repository, source);
    assert.equal(await client.getBranchHead(repository), initial);

    const first = await git.clone(repository, join(root, "first"));
    const stale = await git.clone(repository, join(root, "stale"));
    writeFileSync(join(root, "first", "game.txt"), "changed\n");
    const changed = await git.commitAndPush(join(root, "first"), {
      baseCommit: first.commit,
      runId: "integration-change",
    });
    assert.notEqual(changed, initial);
    assert.equal((await client.readFile(repository, changed, "game.txt")).text, "changed\n");
    assert.deepEqual(
      (await client.listFiles(repository, changed)).map((entry) => entry.path),
      ["game.txt"],
    );

    writeFileSync(join(root, "stale", "game.txt"), "conflict\n");
    await assert.rejects(
      git.commitAndPush(join(root, "stale"), {
        baseCommit: stale.commit,
        runId: "integration-conflict",
      }),
      (error) => error instanceof RepositoryError && error.code === "source_conflict",
    );

    const rollback = await git.clone(repository, join(root, "rollback"));
    const rolledBack = await git.restoreAndPush(join(root, "rollback"), {
      baseCommit: rollback.commit,
      targetCommit: initial,
      runId: "integration-rollback",
    });
    assert.notEqual(rolledBack, initial);
    assert.equal((await client.readFile(repository, rolledBack, "game.txt")).text, "initial\n");
  } finally {
    await client.deleteRepository(repository).catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});
