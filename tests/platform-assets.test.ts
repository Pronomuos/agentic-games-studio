import assert from "node:assert/strict";
import test from "node:test";
import { safeAssetKey } from "../apps/platform-api/src/asset-key.js";

test("platform assets allow only game, release and thumbnail object keys", () => {
  assert.equal(safeAssetKey("releases/rel_1/index.html"), "releases/rel_1/index.html");
  assert.equal(safeAssetKey("games/game_abc/2/index.html"), "games/game_abc/2/index.html");
  assert.equal(safeAssetKey("thumbnails/game_1/cover.webp"), "thumbnails/game_1/cover.webp");
  assert.equal(safeAssetKey("uploads/game.zip"), null);
  assert.equal(safeAssetKey("releases/%2e%2e/secret"), null);
  assert.equal(safeAssetKey("releases\\..\\secret"), null);
  assert.equal(safeAssetKey("%E0%A4%A"), null);
});
