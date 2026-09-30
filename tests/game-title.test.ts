import assert from "node:assert/strict";
import test from "node:test";
import {
  DRAFT_GAME_TITLE,
  GAME_TITLE_MAX_LENGTH,
  normalizeGameTitle,
} from "../packages/shared/src/game-title.js";
import {
  gameReadyMessage,
  publishedMessage,
} from "../packages/telegram/src/messages.js";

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

test("gameReadyMessage does not include publication instructions", () => {
  const text = gameReadyMessage();
  assert.equal(text, "Игра готова к запуску.");
  assert.doesNotMatch(text, /«/);
});

test("publishedMessage includes the share link", () => {
  const url = "https://t.me/flumen_games_bot?start=game_0123456789abcdef";
  const text = publishedMessage("Snowman", url);
  assert.match(text, /Snowman/);
  assert.match(text, /Поделиться: https:\/\//);
  assert.doesNotMatch(text, /Ссылка для шеринга/);
  assert.ok(text.includes(url));
});
