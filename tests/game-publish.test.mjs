import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  failedPublishFields,
  gameArtifactPrefix,
  isCurrentGeneration,
  isManagedArtifactPrefix,
  shouldReuseActivePublish,
} from "../apps/platform-api/src/publish-state.ts";

test("identical in-flight or ready request is reused; a different request starts a new generation", () => {
  const current = { publishRequestKey: "abc", publishStatus: "building" };
  assert.equal(shouldReuseActivePublish(current, "abc"), true);
  assert.equal(shouldReuseActivePublish({ ...current, publishStatus: "uploading" }, "abc"), true);
  assert.equal(shouldReuseActivePublish({ ...current, publishStatus: "validating" }, "abc"), true);
  assert.equal(shouldReuseActivePublish({ ...current, publishStatus: "ready" }, "abc"), true);
  assert.equal(shouldReuseActivePublish({ ...current, publishStatus: "failed" }, "abc"), false);
  assert.equal(shouldReuseActivePublish({ ...current, publishStatus: "idle" }, "abc"), false);
  assert.equal(shouldReuseActivePublish(current, "other"), false);
});

test("only the latest generation can switch files after overlapping publishes", () => {
  const game = { publishGeneration: 8 };
  assert.equal(isCurrentGeneration(game, 8), true);
  assert.equal(isCurrentGeneration(game, 7), false);
  assert.equal(isCurrentGeneration(null, 8), false);
});

test("failed publish fields never include the live artifact or visibility", () => {
  const fields = failedPublishFields();
  assert.equal(fields.publishStatus, "failed");
  assert.equal("artifactUrl" in fields && fields.artifactUrl === undefined, true);
  assert.equal(fields.artifactPrefix, undefined);
  assert.equal(fields.visibility, undefined);
});

test("artifact prefixes are scoped to per-generation game folders", () => {
  assert.equal(gameArtifactPrefix("game_ab", 3), "games/game_ab/3");
  assert.equal(isManagedArtifactPrefix("games/game_abc123/4"), true);
  assert.equal(isManagedArtifactPrefix("releases/rel_live1"), false);
  assert.equal(isManagedArtifactPrefix("uploads/game_abc123/4"), false);
  assert.equal(isManagedArtifactPrefix("../games/game_abc123/4"), false);
});

test("hard delete collects artifact, thumbnail, and upload cleanup prefixes", async () => {
  const { collectGameStorageCleanupPrefixes } = await import("../apps/platform-api/src/publish-state.ts");
  const prefixes = collectGameStorageCleanupPrefixes({
    id: "game_abc123",
    publishGeneration: 2,
    artifactPrefix: "games/game_abc123/2",
  });
  assert.ok(prefixes.includes("games/game_abc123/1"));
  assert.ok(prefixes.includes("games/game_abc123/2"));
  assert.ok(prefixes.includes("thumbnails/game_abc123"));
  assert.ok(prefixes.includes("uploads/game_abc123"));
});

test("building and validating map to processing in external status", async () => {
  const { externalPublishStatus } = await import("../packages/shared/src/publish-status.js");
  assert.equal(externalPublishStatus("building"), "processing");
  assert.equal(externalPublishStatus("validating"), "processing");
  assert.equal(externalPublishStatus("ready"), "ready");
});

test("CLI hides deployments and returns only the current game", async () => {
  const root = join(import.meta.dirname, "..");
  const pkg = JSON.parse(await readFile(join(root, "packages/games-publish/package.json"), "utf8"));
  const cli = await readFile(join(root, "packages/games-publish/src/cli.ts"), "utf8");
  const index = await readFile(join(root, "packages/games-publish/src/index.ts"), "utf8");
  assert.equal(pkg.name, "@flumen-publish/games");
  const { CLI_USER_AGENT } = await import("../packages/games-publish/src/constants.js");
  assert.equal(CLI_USER_AGENT, `${pkg.name}/${pkg.version}`);
  assert.doesNotMatch(cli, /deploymentStatus|deployPreview|publishDeployment/);
  assert.doesNotMatch(index, /deploymentStatus|deployPreview|publishDeployment/);
});
