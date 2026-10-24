import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import test from "node:test";
import { packageFromVirtualFiles } from "../packages/games-publish/src/archive.js";
import { inspectWorldArchive, publishInstructions } from "../apps/web/src/lib/publish-archive.js";
import { scopePermissions } from "../apps/web/src/lib/access.js";
import { linkedWorldUrl, validBrowserPublication, validLinkedPublication } from "../apps/platform-api/src/services/browser-publication.js";
import { mockPlatformApi, resetMockPlatformAuth, resetMockPlatformStudio, resetMockPlatformDevices } from "../packages/mock_data/src/platform/mock-api.js";
import type { Game, Profile } from "../packages/mock_data/src/platform/types.js";

const request = <T>(path: string, method = "GET", body?: object) => mockPlatformApi<T>(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) })!;
test.beforeEach(() => { resetMockPlatformAuth(); resetMockPlatformStudio(); resetMockPlatformDevices(); });

test("browser archive inspection accepts actual publish packages and rejects a nested entry or traversal", async () => {
  const packaged = await packageFromVirtualFiles([{ path: "index.html", content: "<title>Garden</title>" }, { path: "assets/main.js", content: "console.log('garden')" }], "static");
  try {
    const data = await readFile(packaged.archive);
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    assert.equal(inspectWorldArchive(buffer).entries, 2);
    const missing = Buffer.from(data); let location = 0;
    while ((location = missing.indexOf("index.html", location)) !== -1) { missing.write("other.html", location); location += 10; }
    assert.throws(() => inspectWorldArchive(missing.buffer.slice(missing.byteOffset, missing.byteOffset + missing.byteLength)), /index.html/);
    const unsafe = Buffer.from(data); location = 0;
    while ((location = unsafe.indexOf("index.html", location)) !== -1) { unsafe.write("../bad.htm", location); location += 10; }
    assert.throws(() => inspectWorldArchive(unsafe.buffer.slice(unsafe.byteOffset, unsafe.byteOffset + unsafe.byteLength)), /unsupported file paths/);
    assert.throws(() => inspectWorldArchive(new Uint8Array([1, 2, 3]).buffer), /readable ZIP/);
  } finally { await rm(packaged.temp!, { recursive: true, force: true }); await rm(packaged.materializedRoot, { recursive: true, force: true }); }
});

test("browser publication validation fails before drafts are created for invalid transports", () => {
  const body = { title: "A garden", description: "A place for friends.", category: "nature", visibility: "unlisted", kind: "static", engine: "html5", requestKey: "attempt_1234", sha256: "a".repeat(64) };
  assert.equal(validBrowserPublication(body), true);
  for (const patch of [{ title: 5 }, { title: "" }, { requestKey: "" }, { sha256: "x" }, { visibility: "friends" }, { kind: "source" }, { description: {} }, { thumbnailContentType: "image/svg+xml" }, { tags: [3] }]) assert.equal(validBrowserPublication({ ...body, ...patch }), false);
  assert.equal(validBrowserPublication({ ...body, gameId: "existing", title: undefined }), false);
  assert.equal(validBrowserPublication(null), false);
});

test("people search returns profiles independently, with no private worlds or internal profile fields", () => {
  const result = request<{ items: Game[]; people: { id: string; handle: string; bio: string }[] }>("/api/search?q=garden");
  assert.ok(result.people.some((person) => person.handle === "pixel-mira"));
  assert.ok(result.people.some((person) => person.handle === "quiet-luna"));
  assert.ok(result.people.every((person) => !("games" in person) && !("following" in person)));
  assert.ok(result.items.every((world) => world.visibility === "public"));
  const justPeople = request<{ people: unknown[] }>("/api/search?q=quiet-luna");
  assert.ok(justPeople.people.length);
  assert.deepEqual(request<{ people: unknown[] }>("/api/search?q=").people, []);
});

test("linked publication validates HTTPS addresses and metadata without an archive", () => {
  const body = { title: "A garden", url: "https://garden.vercel.app/", visibility: "unlisted", requestKey: "link_attempt_123" };
  assert.equal(validLinkedPublication(body), true);
  for (const url of ["javascript:alert(1)", "data:text/html,world", "http://garden.test", "https://user:secret@garden.test", "not a url", ""]) {
    assert.equal(validLinkedPublication({ ...body, url }), false);
    assert.equal(linkedWorldUrl(url), null);
  }
  assert.equal(validLinkedPublication({ ...body, visibility: "friends" }), false);
  assert.equal(validLinkedPublication({ ...body, title: 123 }), false);
  assert.equal(validLinkedPublication({ ...body, requestKey: "" }), false);
  assert.equal(linkedWorldUrl("  https://garden.vercel.app  "), "https://garden.vercel.app/");
});

test("linked worlds keep their source URL, privacy, comments, and ID across updates", () => {
  type Publish = { gameId: string; status: string; publicUrl: string };
  const body = { title: "A linked garden", url: "https://garden.vercel.app/", description: "A garden for friends.", category: "nature", visibility: "unlisted", requestKey: "link_attempt_123" };
  const result = request<Publish>("/api/studio/publish/link", "POST", body);
  assert.equal(result.status, "ready");
  assert.equal(request<Publish>("/api/studio/publish/link", "POST", body).gameId, result.gameId);
  assert.equal(request<Game & { playUrl: string }>(`/api/games/${result.gameId}`).playUrl, body.url);
  assert.equal(request<{ items: Game[] }>("/api/feed?tab=new").items.some((world) => world.id === result.gameId), false);
  const comment = request<{ id: string }>(`/api/games/${result.gameId}/comments`, "POST", { body: "A lovely little place." });
  const update = request<Publish>("/api/studio/publish/link", "POST", { ...body, gameId: result.gameId, requestKey: "link_attempt_456", url: "https://garden-v2.vercel.app/" });
  assert.equal(update.gameId, result.gameId);
  assert.equal(update.publicUrl, result.publicUrl);
  assert.equal(request<Game & { playUrl: string }>(`/api/games/${result.gameId}`).playUrl, "https://garden-v2.vercel.app/");
  assert.ok(JSON.stringify(request(`/api/games/${result.gameId}/comments`)).includes(comment.id));
  assert.throws(() => request("/api/studio/publish/link", "POST", { ...body, requestKey: "wrong_owner_123", gameId: "world-garden" }), /not_found/);
  request("/api/auth/sign-out", "POST");
  assert.equal(request<Game>(`/api/games/${result.gameId}`).visibility, "unlisted");
  assert.throws(() => request("/api/studio/publish/link", "POST", body), /unauthorized/);
});

test("mock publication reuses attempts, checks generation, and lists link worlds only on the profile", () => {
  type Publish = { gameId: string; status: string; generation: number; publicUrl: string | null; requestKey: string };
  const body = { title: "Our garden", description: "A little place.", category: "nature", visibility: "unlisted", requestKey: "browser_attempt_123", sha256: "a".repeat(64) };
  const created = request<Publish>("/api/studio/publish", "POST", body);
  assert.equal(request<Publish>("/api/studio/publish", "POST", body).gameId, created.gameId);
  const path = `/api/studio/games/${created.gameId}/publish`;
  assert.throws(() => mockPlatformApi(path + "/archive", { method: "PUT", body: new Blob(["zip"]), headers: { "X-Publish-Generation": "0" } }), /superseded/);
  const uploaded = mockPlatformApi<Publish>(path + "/archive", { method: "PUT", body: new Blob(["zip"]), headers: { "X-Publish-Generation": String(created.generation) } })!;
  assert.equal(uploaded.status, "processing");
  const ready = request<Publish>(path);
  assert.equal(ready.status, "ready"); assert.match(ready.publicUrl!, /^\/worlds\//);
  assert.equal(request<Publish>("/api/studio/publish", "POST", body).status, "ready");
  assert.equal(request<{ items: Game[] }>("/api/feed?tab=new").items.some((world) => world.id === created.gameId), false);
  request("/api/auth/sign-out", "POST");
  assert.equal(request<Game>(`/api/games/${created.gameId}`).visibility, "unlisted");
  assert.equal(request<Profile>("/api/creators/demo-player").games.some((world) => world.id === created.gameId), true);
  assert.throws(() => request(path), /unauthorized/);
});

test("connection consent exposes write/publish permissions and device choices persist", () => {
  assert.deepEqual(scopePermissions("games:read games:write games:publish games:read offline_access").map((row) => row.scope), ["games:read", "games:write", "games:publish", "offline_access"]);
  assert.equal(request<{ status: string }>("/api/auth/device?user_code=A7K2-L9V3").status, "pending");
  request("/api/auth/device/approve", "POST", { userCode: "A7K2-L9V3" });
  assert.equal(request<{ status: string }>("/api/auth/device?user_code=A7K2-L9V3").status, "approved");
  assert.throws(() => request("/api/auth/device/deny", "POST", { userCode: "A7K2-L9V3" }), /not_found/);
  assert.match(publishInstructions(), /--visibility unlisted/);
  const command = publishInstructions({ title: "Mira's garden", description: "$(echo hello)", category: "nature", visibility: "unlisted" });
  assert.ok(command.includes("'Mira'\\''s garden'"));
  assert.ok(command.includes("'$(echo hello)'"));
  assert.ok(publishInstructions({ title: "Garden", description: "Updated.", category: "nature", visibility: "unlisted", gameId: "world_existing" }).includes("--game 'world_existing'"));
});
