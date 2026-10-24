import assert from "node:assert/strict";
import test from "node:test";
import { createPublishService } from "../packages/platform-publish/src/index.js";
import type { PlatformDb } from "../packages/platform-db/src/index.js";

const service = createPublishService({
  releaseStorage: "local", r2AccountId: "", r2AccessKeyId: "", r2SecretAccessKey: "",
  uploadBucket: "", releaseBucket: "", localUploadsRoot: "/tmp/flumen-unused-uploads",
  localReleasesRoot: "/tmp/flumen-unused-releases", playBaseUrl: "https://play.example.com",
  webPublicUrl: "https://example.com",
}, async () => {}, async () => {});

function database() {
  let row = {
    id: "game_abc", ownerId: "owner", title: "Live title", slug: "live-title", description: "Live description",
    visibility: "public", artifactUrl: "https://play.example.com/games/game_abc/0/index.html",
    artifactPrefix: "games/game_abc/0", publishGeneration: 0, publishKind: null,
    publishedAt: new Date(), uploadToDraft: false, draftRevision: null,
  };
  const tx = {
    execute: async () => {}, query: { games: { findFirst: async () => row } },
    update: () => ({ set: (values: object) => ({ where: () => ({ returning: async () => {
      row = { ...row, ...values }; return [row];
    } }) }) }),
  };
  return { db: { transaction: (run: (value: typeof tx) => unknown) => run(tx) } as unknown as PlatformDb, row: () => row };
}
const metadata = { engine: "html5", sha256: "a".repeat(64), requestKey: "request-1", title: "Confirmed title", description: "" };

test("CLI draft upload preserves live metadata and returns the editor instead of a public URL", async () => {
  const { db, row } = database();
  const result = await service.startPublishForGame(db, "game_abc", "owner", { ...metadata, saveAsDraft: true });
  assert.ok("game" in result);
  const game = result.game!;
  assert.equal(row().title, "Live title");
  assert.equal(row().description, "Live description");
  assert.equal(game.draftRevision?.title, "Confirmed title");
  assert.equal(game.draftRevision?.description, "");
  assert.equal(game.draftRevision?.generation, game.publishGeneration);
  const dto = service.publishDto(game);
  assert.equal(dto.publicUrl, null);
  assert.equal(dto.draft, true);
  assert.equal(dto.editorUrl, "https://example.com/workspace/worlds/game_abc/draft");
  await service.startPublishForGame(db, "game_abc", "owner", { ...metadata, saveAsDraft: true });
  assert.equal(row().publishGeneration, 1, "retry reuses the current draft generation");
});

test("MCP direct publication retains the shared service's existing behavior", async () => {
  const { db, row } = database();
  const result = await service.startPublishForGame(db, "game_abc", "owner", metadata);
  assert.ok("game" in result);
  assert.equal(row().title, "Confirmed title");
  assert.equal(row().description, "");
  assert.equal(row().draftRevision, null);
  assert.equal(service.publishDto(result.game!).draft, false);
});
