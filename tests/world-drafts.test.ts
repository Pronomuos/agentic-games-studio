import assert from "node:assert/strict";
import test from "node:test";
import { mockPlatformApi, resetMockPlatformAuth, resetMockPlatformStudio } from "../packages/mock_data/src/platform/mock-api.js";
import { draftInstructions } from "../apps/web/src/lib/world-drafts.js";
import type { MockDraft } from "../packages/mock_data/src/platform/draft-fixtures.js";

test.beforeEach(() => { resetMockPlatformAuth(); resetMockPlatformStudio(); });
const request = async <T>(path: string, method = "GET", body?: unknown) => await mockPlatformApi<T>(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) })!;

test("private draft assets cannot be requested through public paths or escape a signed scope", async () => {
  const { safeAssetKey, safeDraftPath } = await import("../apps/platform-api/src/asset-key.js");
  assert.equal(safeAssetKey("drafts/game_abc/1/build/index.html"), null);
  assert.equal(safeAssetKey("previews/game_abc/1.mp4"), "previews/game_abc/1.mp4");
  assert.equal(safeDraftPath("assets/main.js"), "assets/main.js");
  for (const path of ["../secret", "%2e%2e/secret", "%252e%252e/secret", "assets\\secret", "/index.html", "assets//x", "x\0.html"]) assert.equal(safeDraftPath(path), null, path);
});
test("new uploaded world stays private until approved publication, which needs no video", async () => {
  const path = "/api/studio/games/world-cli-garden-draft/draft";
  const d = await request<MockDraft>(path);
  assert.ok(d.previewUrl); assert.equal(d.published, false);
  const feed = await request<{ items: { id: string }[] }>("/api/feed?tab=new");
  assert.ok(!feed.items.some(g => g.id === d.gameId));
  assert.equal(d.video, null);
  await request(path + "/publish", "POST", { version: d.version });
  const published = await request<MockDraft>(path);
  assert.equal(published.published, true); assert.equal(published.video, null);
  const live = await request<{ visibility: string; previewVideoUrl?: string }>(`/api/games/${d.gameId}`);
  assert.equal(live.visibility, d.visibility); assert.equal(live.previewVideoUrl, undefined);
  await request("/api/auth/sign-out", "POST");
  await assert.rejects(request(path), /unauthorized/);
});
test("draft update isolates live text, checks conflicts and publishes exactly once", async () => {
  const path = "/api/studio/games/world-ship-study/draft";
  const liveBefore = await request<{ title: string; commentCount: number; id: string }>("/api/games/world-ship-study");
  const d = await request<MockDraft>(path);
  const changed = await request<MockDraft>(path, "PATCH", { version: d.version, title: "A ship with a new cabin" });
  assert.equal((await request<typeof liveBefore>("/api/games/world-ship-study")).title, liveBefore.title);
  await assert.rejects(request(path, "PATCH", { version: d.version, description: "Stale text" }), /draft_conflict/);
  const result = await request(path + "/publish", "POST", { version: changed.version });
  assert.deepEqual(await request(path + "/publish", "POST", { version: changed.version }), result);
  const liveAfter = await request<typeof liveBefore>("/api/games/world-ship-study");
  assert.equal(liveAfter.title, changed.title); assert.equal(liveAfter.id, liveBefore.id); assert.equal(liveAfter.commentCount, liveBefore.commentCount);
  await assert.rejects(request(path, "PATCH", { version: changed.version, title: "Too late" }), /draft_already_published/);
});
test("agent instructions target this draft and reserve publication for the author", () => {
  const text = draftInstructions("game_abc");
  assert.match(text, /games draft 'game_abc'/); assert.match(text, /--video/); assert.match(text, /--version/);
  assert.match(text, /Never publish automatically/); assert.match(text, /games publish 'game_abc' --version <reviewed-version>/);
});

test("a ready draft publishes with an empty description, but never with an empty title", async () => {
  const path = "/api/studio/games/world-ship-study/draft";
  const d = await request<MockDraft>(path);
  const empty = await request<MockDraft>(path, "PATCH", { version: d.version, title: "   ", description: "" });
  await assert.rejects(request(path + "/publish", "POST", { version: empty.version }), /draft_incomplete/);
  const ready = await request<MockDraft>(path, "PATCH", { version: empty.version, title: "A ship" });
  await request(path + "/publish", "POST", { version: ready.version });
  const live = await request<{ title: string; description: string }>("/api/games/world-ship-study");
  assert.equal(live.title, "A ship");
  assert.equal(live.description, "");
});

test("draft metadata enforces the same title and description limits as uploads", async () => {
  const path = "/api/studio/games/world-ship-study/draft";
  const d = await request<MockDraft>(path);
  for (const invalid of [{ title: "a".repeat(101) }, { description: "a".repeat(5001) }]) {
    await assert.rejects(request(path, "PATCH", { version: d.version, ...invalid }), /invalid_input/);
  }
  const boundary = await request<MockDraft>(path, "PATCH", { version: d.version, title: "a".repeat(100), description: "a".repeat(5000) });
  assert.equal(boundary.title.length, 100);
  assert.equal(boundary.description.length, 5000);
});

test("video byte ranges support explicit, open and suffix requests", async () => {
  const { byteRange } = await import("../apps/platform-api/src/byte-range.js");
  assert.deepEqual(byteRange("bytes=0-31", 100), { start: 0, end: 31, contentRange: "bytes 0-31/100" });
  assert.deepEqual(byteRange("bytes=80-", 100), { start: 80, end: 99, contentRange: "bytes 80-99/100" });
  assert.deepEqual(byteRange("bytes=-20", 100), { start: 80, end: 99, contentRange: "bytes 80-99/100" });
  for (const range of ["bytes=100-", "bytes=20-10", "bytes=-0", "bytes=0-2,5-9"]) assert.throws(() => byteRange(range, 100), /invalid_range/);
});
