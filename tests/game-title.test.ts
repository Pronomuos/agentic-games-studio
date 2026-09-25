import assert from "node:assert/strict";
import test from "node:test";
import {
  DRAFT_GAME_TITLE,
  GAME_TITLE_MAX_LENGTH,
  normalizeGameTitle,
} from "../packages/shared/src/game-title.js";
import { gameReadyMessage } from "../packages/telegram/src/messages.js";

test("normalizeGameTitle trims and caps length", () => {
  assert.equal(normalizeGameTitle("  My Game  "), "My Game");
  assert.equal(
    normalizeGameTitle("x".repeat(GAME_TITLE_MAX_LENGTH + 10))!.length,
    GAME_TITLE_MAX_LENGTH,
  );
});

test("normalizeGameTitle rejects empty", () => {
  assert.equal(normalizeGameTitle(""), null);
  assert.equal(normalizeGameTitle("   "), null);
});

test("DRAFT_GAME_TITLE is Untitled", () => {
  assert.equal(DRAFT_GAME_TITLE, "Untitled");
});

test("gameReadyMessage does not include draft title", () => {
  const text = gameReadyMessage();
  assert.match(text, /публикации/i);
  assert.doesNotMatch(text, /«/);
});
