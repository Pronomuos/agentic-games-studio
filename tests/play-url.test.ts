import assert from "node:assert/strict";
import test from "node:test";
import {
  isSameOriginReleaseUrl,
  sameOriginGameEmbedUrl,
} from "../apps/miniapp/src/play-url.js";

test("sameOriginGameEmbedUrl rewrites API host to miniapp path", () => {
  const global = globalThis as typeof globalThis & {
    window?: { location: { origin: string } };
  };
  global.window = { location: { origin: "https://games.flumen.tech" } };

  assert.equal(
    sameOriginGameEmbedUrl(
      "https://games-api.flumen.tech/static/releases/rel_abc/index.html",
    ),
    "https://games.flumen.tech/static/releases/rel_abc/index.html",
  );
  assert.equal(
    sameOriginGameEmbedUrl(
      "https://games.flumen.tech/static/releases/rel_abc/index.html",
    ),
    "https://games.flumen.tech/static/releases/rel_abc/index.html",
  );
  assert.equal(
    sameOriginGameEmbedUrl("https://example.com/other"),
    "https://example.com/other",
  );

  delete global.window;
});

test("isSameOriginReleaseUrl detects release paths", () => {
  assert.equal(
    isSameOriginReleaseUrl(
      "https://games.flumen.tech/static/releases/rel_x/index.html",
    ),
    true,
  );
  assert.equal(isSameOriginReleaseUrl("https://games.flumen.tech/"), false);
});
