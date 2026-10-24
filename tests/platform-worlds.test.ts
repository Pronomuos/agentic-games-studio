import assert from "node:assert/strict";
import test from "node:test";
import { worldSummary } from "../apps/web/src/lib/worlds.js";
import { mockPlatformApi, resetMockPlatformAuth, resetMockPlatformStudio } from "../packages/mock_data/src/platform/mock-api.js";
import type { Game, GameDetail, Profile } from "../packages/mock_data/src/platform/types.js";

function get<T>(path: string) { return mockPlatformApi<T>(path)!; }
function request<T>(path: string, method: string, body?: unknown) {
  return mockPlatformApi<T>(path, { method, body: JSON.stringify(body ?? {}) })!;
}
test.beforeEach(() => { resetMockPlatformAuth(); resetMockPlatformStudio(); });

test("a personal profile includes models, learning worlds, experiments, and private owner work", () => {
  const profile = get<Profile>("/api/creators/demo-player");
  assert.ok(profile.coverUrl);
  assert.ok(profile.collections?.length);
  assert.ok(profile.games.some((world) => world.experienceType === "3D model"));
  assert.ok(profile.games.some((world) => world.category === "nature"));
  assert.ok(profile.games.some((world) => world.tags.includes("simple")));
  assert.ok(profile.games.some((world) => world.visibility === "private"));
  const detail = get<GameDetail>("/api/games/world-pocket-orbits");
  assert.match(detail.playUrl, /^\/mock-world\.html\?/);
  assert.ok(detail.description.length > 60);
});

test("link worlds appear in visitor profiles but stay out of discovery, while private worlds remain owner-only", () => {
  for (const tab of ["play", "new", "following"]) {
    const feed = get<{ items: Game[] }>(`/api/feed?tab=${tab}`);
    assert.ok(feed.items.every((world) => world.visibility === "public"));
  }
  request("/api/auth/sign-out", "POST");
  const visitor = get<Profile>("/api/creators/demo-player");
  assert.ok(visitor.games.every((world) => world.visibility !== "private" && world.publishedAt));
  assert.ok(visitor.games.some((world) => world.id === "world-night-drive" && world.visibility === "unlisted"));
  assert.ok(visitor.games.some((world) => world.id === "world-tiny-island" && world.visibility === "unlisted"));
  assert.ok(!visitor.games.some((world) => world.id === "world-cli-garden-draft"));
  assert.throws(() => get("/api/games/world-rainy-window"), /not_found/);
  assert.equal(get<GameDetail>("/api/games/world-night-drive").visibility, "unlisted");
  for (const tab of ["play", "new"]) assert.ok(get<{ items: Game[] }>(`/api/feed?tab=${tab}`).items.every((world) => world.visibility === "public"));
  assert.ok(!get<{ items: Game[] }>("/api/search?q=Nowhere").items.some((world) => world.id === "world-night-drive"));
  assert.equal(get<{ items: Game[] }>("/api/search?q=quiet%20afternoon").items.length, 0);
});

test("profile edits use the existing profile contract and update world author information", () => {
  const before = get<Profile>("/api/studio/profile");
  request("/api/studio/profile", "PATCH", { displayName: "  A new name  ", bio: "A personal corner." });
  assert.equal(get<Profile>("/api/creators/demo-player").displayName, "A new name");
  assert.equal(get<GameDetail>("/api/games/world-ship-study").creator.displayName, "A new name");
  request("/api/studio/profile", "PATCH", { displayName: before.displayName, bio: before.bio });
  request("/api/auth/sign-out", "POST");
  assert.throws(() => request("/api/studio/profile", "PATCH", { bio: "No access" }), /unauthorized/);
});

test("world comments seed relevant discussion, matching count and author identity", () => {
  const detail = get<GameDetail>("/api/games/world-ship-study");
  const comments = get<import("../packages/mock_data/src/platform/types.js").Comment[]>("/api/games/world-ship-study/comments?sort=new");
  assert.equal(comments.reduce((total, root) => total + 1 + root.replies.length, 0), detail.commentCount);
  assert.match(comments[0].body!, /ropes/);
  assert.equal(comments[0].userId, comments[0].author.userId);
  assert.equal(comments[0].replies[0].userId, detail.creator.id);
  assert.equal(comments[0].replies[0].parentId, comments[0].id);
  const top = get<import("../packages/mock_data/src/platform/types.js").Comment[]>("/api/games/world-ship-study/comments?sort=top");
  assert.ok(top[0].likeCount >= top[1].likeCount);
  const garden = get<import("../packages/mock_data/src/platform/types.js").Comment[]>("/api/games/world-botanical-garden/comments");
  assert.match(garden[0].body!, /olive tree/);
  assert.ok(garden.every((root) => root.gameId === "world-botanical-garden"));
  assert.equal(garden.reduce((total, root) => total + 1 + root.replies.length, 0), get<GameDetail>("/api/games/world-botanical-garden").commentCount);
});

test("a world's author text is shared by discovery and detail, including after an edit", () => {
  const story = "Three evenings building a ship.\n\nThere is a little surprise in the cabin.";
  request("/api/studio/games/world-ship-study", "PATCH", { description: story });
  const feed = get<{ items: Game[] }>("/api/feed?tab=new").items.find((world) => world.id === "world-ship-study")!;
  const detail = get<GameDetail>("/api/games/world-ship-study");
  assert.equal(feed.description, story);
  assert.equal(detail.description, story);
  assert.equal(worldSummary({ ...feed, summary: "An obsolete second caption." }), story);
  assert.equal(feed.id, detail.id);
  assert.equal(feed.commentCount, detail.commentCount);
});
