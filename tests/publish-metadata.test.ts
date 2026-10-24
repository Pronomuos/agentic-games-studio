import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { validBrowserPublication } from "../apps/platform-api/src/services/browser-publication.js";
import { uploadWorld } from "../packages/games-publish/src/publishing.js";
import { publishInstructions } from "../apps/web/src/lib/publish-archive.js";
import { draftInstructions } from "../apps/web/src/lib/world-drafts.js";

const metadata = { title: "A garden", requestKey: "request-1234", sha256: "a".repeat(64), visibility: "unlisted", kind: "static", engine: "html5" };

test("uploads require a title even for an existing world, and description is optional", () => {
  for (const gameId of [undefined, "game_existing"]) {
    assert.equal(validBrowserPublication({ ...metadata, gameId }), true);
    assert.equal(validBrowserPublication({ ...metadata, gameId, description: "" }), true);
    for (const title of [undefined, "", "   ", "a".repeat(101)]) {
      assert.equal(validBrowserPublication({ ...metadata, gameId, title }), false);
    }
  }
  assert.equal(validBrowserPublication({ ...metadata, title: "a".repeat(100), description: "a".repeat(5000) }), true);
  assert.equal(validBrowserPublication({ ...metadata, description: "a".repeat(5001) }), false);
});

test("SDK rejects missing or invalid upload metadata before accessing files or the network", async () => {
  for (const title of [undefined, "", "   ", "a".repeat(101)]) {
    await assert.rejects(uploadWorld({ title: title as string, gameId: "game_existing", buildDir: "/missing-build" }), /title with 1–100 characters/);
  }
  await assert.rejects(uploadWorld({ title: "A garden", description: "a".repeat(5001), buildDir: "/missing-build" }), /5,000 characters/);
});

test("CLI never substitutes a folder name when --title is missing or blank", () => {
  const root = new URL("..", import.meta.url);
  for (const args of [[], ["--title", "   "], ["--game", "game_existing"]]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "packages/games-publish/src/cli.ts", "games", "upload", "--dir", "/missing-build", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Provide --title with 1–100 characters/);
  }
});

test("agent prompts require an explicit answer before writing metadata, including prefilled values", () => {
  for (const prompt of [publishInstructions(), publishInstructions({ title: "Prefilled", description: "", category: "other", visibility: "unlisted" }), draftInstructions("game_existing")]) {
    assert.match(prompt, /must ask and wait for my explicit answer/);
    assert.match(prompt, /optional, up to 5,000 characters/);
    assert.match(prompt, /ask for my explicit approval to publish this exact draft and wait for my answer/);
    assert.match(prompt, /Approval of the title, description or upload is not permission to publish/);
    assert.match(prompt, /games publish .*--version <reviewed-version>/);
    assert.match(prompt, /--video <video-path>/);
    assert.doesNotMatch(prompt, /Never use.*(?:folder|archive).*fallback/);
  }
});
