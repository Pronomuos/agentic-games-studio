import assert from "node:assert/strict";
import test from "node:test";
import { miniAppPlayUrl } from "../packages/shared/src/deeplinks.js";

test("game links use a bot start payload without requiring a named Mini App", () => {
  assert.equal(
    miniAppPlayUrl("@flumen_games_bot", "game_0123456789abcdef_preview"),
    "https://t.me/flumen_games_bot?start=game_0123456789abcdef_preview",
  );
});

test("Mini App start parameter is URL encoded", () => {
  assert.equal(
    miniAppPlayUrl("flumen_games_bot", "game id"),
    "https://t.me/flumen_games_bot?start=game%20id",
  );
});
