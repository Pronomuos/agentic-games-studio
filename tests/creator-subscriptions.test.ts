import assert from "node:assert/strict";
import test from "node:test";
import { createCreatorSubscriptions } from "../apps/web/src/lib/creator-subscriptions.js";
import { mockPlatformApi, resetMockPlatformAuth, resetMockPlatformStudio } from "../packages/mock_data/src/platform/mock-api.js";
import type { Game, Profile } from "../packages/mock_data/src/platform/types.js";

const response = (following = false, subscriberCount = 12) => ({ following, subscriberCount });

test("worlds by one creator share subscription state and deduplicate initial requests", async () => {
  let requests = 0;
  const state = createCreatorSubscriptions(async <T>() => { requests++; return response() as T; });
  await Promise.all([state.load("viewer", "creator"), state.load("viewer", "creator")]);
  assert.equal(requests, 1);
  assert.equal(state.read("viewer", "creator"), state.read("viewer", "creator"));
  assert.deepEqual(state.read("viewer", "creator"), { ...response(), ready: true, busy: false });
});

test("a double click sends one subscription write and refreshes the viewer's subscriptions feed once", async () => {
  const calls: string[] = [];
  const state = createCreatorSubscriptions(async <T>(_path: string, init?: RequestInit) => {
    calls.push(init?.method ?? "GET");
    return (init?.method ? response(true, 13) : response()) as T;
  });
  let changes = 0; const unsubscribe = state.subscribe(() => changes++);
  const first = state.toggle("viewer", "creator"), second = state.toggle("viewer", "creator");
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.deepEqual(calls, ["GET", "PUT"]);
  assert.equal(state.read("viewer", "creator").following, true);
  assert.equal(state.read("viewer", "creator").subscriberCount, 13);
  assert.equal(state.version("viewer"), 1);
  assert.equal(state.version("other-viewer"), 0);
  assert.ok(changes > 0); unsubscribe();
});

test("unsubscribe reads the current state, preserves it on failure, then can be retried", async () => {
  let fail = true; const methods: string[] = [];
  const state = createCreatorSubscriptions(async <T>(_path: string, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    if (init?.method) { if (fail) throw new Error("offline"); return response(false, 11) as T; }
    return response(true) as T;
  });
  await assert.rejects(state.toggle("viewer", "creator"), /offline/);
  assert.equal(state.read("viewer", "creator").following, true);
  assert.equal(state.read("viewer", "creator").busy, false);
  assert.equal(state.version("viewer"), 0);
  fail = false; await state.toggle("viewer", "creator");
  assert.deepEqual(methods, ["GET", "DELETE", "DELETE"]);
  assert.equal(state.read("viewer", "creator").following, false);
});

test("failed initial status cannot turn an existing subscription into another subscribe request", async () => {
  let fail = true; const methods: string[] = [];
  const state = createCreatorSubscriptions(async <T>(_path: string, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    if (fail) throw new Error("offline");
    return response(!init?.method, 12) as T;
  });
  await assert.rejects(state.load("viewer", "creator"));
  fail = false; await state.toggle("viewer", "creator");
  assert.deepEqual(methods, ["GET", "GET", "DELETE"]);
});

test("an in-flight response from one account cannot change another account's subscription", async () => {
  const pending: ((value: ReturnType<typeof response>) => void)[] = [];
  const state = createCreatorSubscriptions(<T>() => new Promise<T>(resolve => pending.push(value => resolve(value as T))));
  const first = state.load("account-A", "creator"), second = state.load("account-B", "creator");
  pending[1](response(false)); await second;
  pending[0](response(true)); await first;
  assert.equal(state.read("account-A", "creator").following, true);
  assert.equal(state.read("account-B", "creator").following, false);
});

test("subscription API, profiles and Following feed agree; duplicate writes do not inflate counts", async () => {
  resetMockPlatformAuth(); resetMockPlatformStudio();
  const request = <T>(path: string, method = "GET") => mockPlatformApi<T>(path, { method, ...(method !== "GET" ? { body: "{}" } : {}) })!;
  const profile = request<Profile>("/api/creators/neon-fox");
  const statusPath = `/api/creators/${profile.userId}/subscription`, followPath = `/api/creators/${profile.userId}/follow`;
  const initial = await request<ReturnType<typeof response>>(statusPath);
  try {
    const subscribed = await request<ReturnType<typeof response>>(followPath, "PUT");
    assert.equal(subscribed.following, true);
    assert.equal(subscribed.subscriberCount, initial.subscriberCount + (initial.following ? 0 : 1));
    assert.deepEqual(await request(followPath, "PUT"), subscribed);
    assert.equal(request<Profile>("/api/creators/neon-fox").following, true);
    const feed = request<{ items: Game[] }>("/api/feed?tab=following");
    assert.ok(feed.items.some(world => world.creator.id === profile.userId));
    assert.ok(feed.items.every(world => world.visibility === "public"));
    await request(followPath, "DELETE");
    assert.ok(!request<{ items: Game[] }>("/api/feed?tab=following").items.some(world => world.creator.id === profile.userId));
    assert.equal(request<Profile>("/api/creators/neon-fox").following, false);
  } finally { await request(followPath, initial.following ? "PUT" : "DELETE"); }
  request("/api/auth/sign-out", "POST");
  assert.equal((await request<ReturnType<typeof response>>(statusPath)).following, false);
  assert.throws(() => request(followPath, "PUT"), /unauthorized/);
  assert.throws(() => request("/api/feed?tab=following"), /unauthorized/);
  resetMockPlatformAuth();
});

test("a creator cannot subscribe to themselves", () => {
  resetMockPlatformAuth();
  const self = mockPlatformApi<Profile>("/api/studio/profile")!;
  assert.throws(() => mockPlatformApi(`/api/creators/${self.userId}/follow`, { method: "PUT", body: "{}" }), /cannot_follow_self/);
});
