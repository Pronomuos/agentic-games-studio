import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { renderGamePlayer } from "../apps/platform-api/src/services/game-player.js";

const game = {
  id: "game_leaf", title: "Under the Leaf", description: "A tiny home.", visibility: "public", publishedAt: "2026-10-18T00:00:00Z",
  artifactUrl: "https://play.example.com/games/leaf/1/index.html", thumbnailUrl: "https://play.example.com/thumbnails/leaf.jpg",
};
const options = { webUrl: "https://flumen.example.com", playBaseUrl: "https://play.example.com", embedded: false, playerCardsEnabled: true };

test("anonymous share HTML contains card metadata and a working script CSP", () => {
  const result = renderGamePlayer(game, options)!;
  assert.match(result.html, /name="twitter:card" content="player"/);
  assert.match(result.html, /name="twitter:player" content="https:\/\/flumen.example.com\/embed\/game_leaf"/);
  assert.match(result.html, /property="og:image" content="https:\/\/play.example.com\/thumbnails\/leaf.jpg"/);
  const script = result.html.match(/<script>([\s\S]*?)<\/script>/)![1];
  assert.ok(result.csp.includes(`'sha256-${createHash("sha256").update(script).digest("base64")}'`));
  assert.ok(!result.html.includes("<iframe"), "The game must not load before Play");
  assert.match(result.csp, /frame-ancestors 'self' https:\/\/x.com/);
});

test("private, unpublished and unexpected build origins are never embedded", () => {
  for (const override of [
    { visibility: "private" }, { publishedAt: null }, { artifactUrl: null }, { artifactUrl: "javascript:alert(1)" },
    { artifactUrl: "https://evil.example/index.html" }, { artifactUrl: "https://user:secret@play.example.com/game.html" },
  ]) assert.equal(renderGamePlayer({ ...game, ...override }, options), null);
  assert.equal(renderGamePlayer(game, { ...options, playBaseUrl: "https://play.example.com/releases" }), null);
  assert.ok(renderGamePlayer({ ...game, visibility: "unlisted" }, options));
});

test("game metadata cannot escape into HTML or scripts; card mode can be disabled", () => {
  const result = renderGamePlayer({ ...game, title: '"></title><script>alert(1)</script>', thumbnailUrl: "javascript:alert(1)" }, options)!;
  assert.ok(!result.html.includes("<script>alert(1)</script>"));
  assert.ok(!result.html.includes('src="javascript:'));
  assert.match(result.html, /name="twitter:card" content="summary_large_image"/);
  assert.doesNotMatch(renderGamePlayer(game, { ...options, playerCardsEnabled: false })!.html, /name="twitter:player"/);
});

test("Play loads one sandboxed game, counts once, and Expand retains the iframe", async () => {
  const listeners = new Map<string, () => void | Promise<void>>();
  const frames: object[] = [];
  let counted = 0;
  let expanded = 0;
  const stage = { dataset: { src: game.artifactUrl, gameId: game.id }, append: (frame: object) => frames.push(frame), requestFullscreen: async () => { expanded++; } };
  const poster = { hidden: false };
  const status = { textContent: "" };
  const document = {
    querySelector: (selector: string) => ({ "#stage": stage, "#poster": poster, "#status": status, h1: { textContent: game.title },
      "#play": { addEventListener: (_: string, fn: () => void) => listeners.set("play", fn) },
      "#expand": { addEventListener: (_: string, fn: () => void) => listeners.set("expand", fn) },
    })[selector],
    createElement: () => ({ setAttribute() {}, addEventListener() {} }),
    addEventListener() {},
  };
  const script = renderGamePlayer(game, options)!.html.match(/<script>([\s\S]*?)<\/script>/)![1];
  runInNewContext(script, { document, fetch: async () => { counted++; }, window: {}, encodeURIComponent });
  await listeners.get("play")!();
  await listeners.get("play")!();
  const frame = frames[0];
  await listeners.get("expand")!();
  assert.equal(poster.hidden, true);
  assert.equal(counted, 1);
  assert.equal(expanded, 1);
  assert.equal(frames.length, 1);
  assert.equal(frames[0], frame);
});

test("share and embed endpoints return HTML, while missing/private games return 404", async () => {
  process.env.PLATFORM_DATABASE_URL ??= "postgresql://unused:unused@localhost/unused";
  const { registerGamePlayerRoutes } = await import("../apps/platform-api/src/routes/sharing.js");
  const require = createRequire(new URL("../apps/platform-api/package.json", import.meta.url));
  const app = require("fastify")();
  registerGamePlayerRoutes(app, { ...options, loadGame: async (id: string) => id === game.id ? game : id === "private" ? { ...game, visibility: "private" } : id === "draft" ? { ...game, publishedAt: null } : undefined });
  try {
    for (const prefix of ["share", "embed"]) {
      const response = await app.inject({ url: `/${prefix}/${game.id}`, headers: { "user-agent": "Twitterbot/1.0" } });
      assert.equal(response.statusCode, 200);
      assert.match(response.headers["content-type"], /text\/html/);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.match(response.headers["content-security-policy"], /frame-ancestors/);
      for (const id of ["private", "missing", "draft"]) assert.equal((await app.inject({ url: `/${prefix}/${id}` })).statusCode, 404);
    }
  } finally { await app.close(); }
});

test("sharing uses the current isolated published origin without exposing draft origins", async () => {
  const { registerGamePlayerRoutes } = await import("../apps/platform-api/src/routes/sharing.js");
  const require = createRequire(new URL("../apps/platform-api/package.json", import.meta.url));
  const app = require("fastify")();
  const published = { ...game, id: "game_ab12", artifactPrefix: "games/game_ab12/3" };
  registerGamePlayerRoutes(app, {
    ...options, gamePreviewDomain: "play.example.com",
    loadGame: async id => id === "draft" ? { ...published, publishedAt: null } : published,
  });
  try {
    for (const route of ["share", "embed"]) {
      const response = await app.inject({ url: `/${route}/game_ab12` });
      assert.equal(response.statusCode, 200);
      assert.match(response.body, /data-src="https:\/\/p-ab12-3\.play\.example\.com\/"/);
      assert.match(response.headers["content-security-policy"], /frame-src https:\/\/p-ab12-3\.play\.example\.com;/);
      assert.equal((await app.inject({ url: `/${route}/draft` })).statusCode, 404);
    }
  } finally { await app.close(); }
});
