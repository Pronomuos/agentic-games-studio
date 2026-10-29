import assert from "node:assert/strict";
import test from "node:test";
import {
  mockPlatformApi,
  resetMockPlatformAuth,
  resetMockPlatformStudio,
} from "../packages/mock_data/src/platform/mock-api.js";

type StudioListRow = {
  id: string;
  title: string;
  slug: string;
  description: string;
};

function request<T>(path: string, method = "GET", body?: Record<string, unknown>) {
  const result = mockPlatformApi<T>(path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return result;
}

function expectThrows(fn: () => unknown, message: RegExp | string) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error);
    if (typeof message === "string") return error.message === message;
    return message.test(error.message);
  });
}

test.beforeEach(() => {
  resetMockPlatformAuth();
  resetMockPlatformStudio();
});

test("studio games list and analytics require auth", () => {
  mockPlatformApi("/api/auth/sign-out", { method: "POST", body: "{}" });
  expectThrows(() => request("/api/studio/games"), /unauthorized/);
  expectThrows(() => request("/api/studio/analytics"), /unauthorized/);
});

test("studio game detail patch and delete lifecycle", () => {
  const listBefore = request<StudioListRow[]>("/api/studio/games")!;
  assert.ok(listBefore.some((game) => game.id === "mock-dream-draft"));

  const detail = request<StudioListRow & { releases: unknown[] }>("/api/studio/games/mock-sky-rail-rumble")!;
  assert.equal(detail.id, "mock-sky-rail-rumble");
  const editedTitle = `${detail.title} (edited)`;

  const patched = request<StudioListRow>("/api/studio/games/mock-sky-rail-rumble", "PATCH", {
    title: editedTitle,
    description: "Updated description for studio test.",
  })!;
  assert.equal(patched.title, editedTitle);
  assert.notEqual(patched.slug, detail.slug);
  assert.equal(patched.description, "Updated description for studio test.");

  const restored = request<StudioListRow>("/api/studio/games/mock-sky-rail-rumble", "PATCH", {
    title: detail.title,
    description: detail.description,
  })!;
  assert.equal(restored.slug, detail.slug);

  const analytics = request<{ plays: number; likes: number; comments: number; games: number; subscribers: number }>(
    "/api/studio/analytics",
  )!;
  assert.ok(analytics.plays >= 0);
  assert.equal(analytics.games, listBefore.length);

  expectThrows(() => request("/api/studio/games/mock-dream-draft", "DELETE"), /confirmation_required/);
  assert.deepEqual(request("/api/studio/games/mock-dream-draft", "DELETE", { confirm: true }), { deleted: true });
  const listAfter = request<StudioListRow[]>("/api/studio/games")!;
  assert.equal(listAfter.length, listBefore.length - 1);
  assert.ok(!listAfter.some((game) => game.id === "mock-dream-draft"));

  expectThrows(() => request("/api/studio/games/mock-dream-draft"), /not_found/);
  expectThrows(() => request("/api/studio/games/mock-dream-draft", "PATCH", { title: "Nope" }), /not_found/);
  expectThrows(() => request("/api/studio/games/mock-dream-draft", "DELETE", { confirm: true }), /not_found/);
});

test("studio game routes reject unknown ids", () => {
  expectThrows(() => request("/api/studio/games/not-a-real-game"), /not_found/);
  expectThrows(() => request("/api/studio/games/not-a-real-game", "PATCH", { title: "X" }), /not_found/);
  expectThrows(() => request("/api/studio/games/not-a-real-game", "DELETE", { confirm: true }), /not_found/);
});
