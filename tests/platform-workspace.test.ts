import assert from "node:assert/strict";
import test from "node:test";
import { mockPlatformApi, resetMockPlatformAuth, resetMockPlatformStudio } from "../packages/mock_data/src/platform/mock-api.js";
import { mockWorkspaceMetrics } from "../packages/mock_data/src/platform/workspace-fixtures.js";
import { metricWindow, hasWorldBuild, worldStatus, type WorkspaceDetail, type WorkspaceWorld } from "../apps/web/src/lib/workspace.js";

test.beforeEach(() => { resetMockPlatformAuth(); resetMockPlatformStudio(); });
function get<T>(path: string) { return mockPlatformApi<T>(path)!; }
const detailPath = "/api/studio/games/world-ship-study";

test("Workspace preview metrics agree with daily data and distinguish unavailable analytics", () => {
  const detail = get<WorkspaceDetail>(detailPath);
  assert.equal(detail.audience?.preview, true);
  assert.equal(detail.metrics.length, 30);
  for (const days of [7, 30]) {
    const period = detail.audience!.periods[days];
    const daily = detail.metrics.slice(-days);
    assert.equal(period.visits, daily.reduce((total, row) => total + row.plays, 0));
    assert.ok(period.people <= period.visits);
    assert.ok(period.activeSeconds >= 210 && period.activeSeconds <= 234);
    assert.ok(period.returnedPercent >= 0 && period.returnedPercent <= 100);
  }
  assert.ok(detail.audience!.periods[7].visits < detail.audience!.periods[30].visits);
  assert.deepEqual(detail, get<WorkspaceDetail>(detailPath));
  const draft = get<WorkspaceDetail>("/api/studio/games/mock-dream-draft");
  assert.equal(worldStatus(draft), "Draft");
  assert.equal(hasWorldBuild(draft), false);
  assert.equal(draft.audience?.periods[30].visits, 0);
  assert.ok(draft.metrics.every((row) => row.plays === 0));
  assert.equal(mockWorkspaceMetrics({ id: "private", publishedAt: "2026-10-01", visibility: "private" }).audience.periods[30].people, 0);
});

test("metric periods fill missing days and exclude earlier/future data", () => {
  const result = metricWindow([{ day: "2026-10-11", plays: 80 }, { day: "2026-10-17", plays: 3 }, { day: "2026-10-19", plays: 50 }], 7, new Date(2026, 9, 18));
  assert.equal(result.length, 7);
  assert.equal(result[0].day, "2026-10-12");
  assert.equal(result[6].day, "2026-10-18");
  assert.equal(result.reduce((total, row) => total + row.plays, 0), 3);
});

test("Workspace saves world metadata and visibility while protecting unbuilt drafts", () => {
  const result = mockPlatformApi<WorkspaceWorld>(detailPath, { method: "PATCH", body: JSON.stringify({ title: "My ship", description: "A closer look.\nA little history.", visibility: "unlisted" }) })!;
  assert.equal(result.title, "My ship");
  assert.equal(result.description, "A closer look.\nA little history.");
  assert.equal(result.visibility, "unlisted");
  assert.equal(result.slug, "my-ship");
  assert.ok(result.updatedAt);
  assert.equal(get<WorkspaceWorld[]>("/api/studio/games").find((row) => row.id === result.id)?.title, "My ship");
  assert.throws(() => mockPlatformApi("/api/studio/games/mock-dream-draft", { method: "PATCH", body: JSON.stringify({ visibility: "public" }) }), /game_not_ready/);
  mockPlatformApi("/api/auth/sign-out", { method: "POST" });
  assert.throws(() => get(detailPath), /unauthorized/);
  assert.throws(() => mockPlatformApi(detailPath, { method: "PATCH", body: JSON.stringify({ title: "No" }) }), /unauthorized/);
});
