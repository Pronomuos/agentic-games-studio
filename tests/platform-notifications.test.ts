import assert from "node:assert/strict";
import test from "node:test";
import { mockPlatformApi, resetMockPlatformAuth, resetMockPlatformNotifications, resetMockPlatformStudio } from "../packages/mock_data/src/platform/mock-api.js";
import { groupNotices, noticeDay, noticePath, type Notice } from "../apps/web/src/lib/notifications.js";
import { notificationPreview } from "../apps/platform-api/src/services/notification-preview.js";

test.beforeEach(() => { resetMockPlatformAuth(); resetMockPlatformStudio(); resetMockPlatformNotifications(); });
const inbox = () => mockPlatformApi<{ items: Notice[]; unread: number }>("/api/notifications")!;
const read = (body: object) => mockPlatformApi("/api/notifications", { method: "POST", body: JSON.stringify(body) });

test("inbox previews resolve real worlds/comments and selective reads preserve other unread items", () => {
  const before = inbox();
  assert.equal(before.unread, 3);
  const comment = before.items.find((row) => row.notification.type === "game_comment")!;
  assert.equal(comment.world?.title, "One very good ship");
  assert.match(comment.comment?.body ?? "", /peek below deck/);
  assert.equal(noticePath(comment, true), "/worlds/world-ship-study/one-very-good-ship?comment=world-ship-study_mira&reply=1#comment-world-ship-study_mira");
  read({ ids: [comment.notification.id] });
  assert.equal(inbox().unread, 2);
  read({ ids: [comment.notification.id, "missing"] });
  assert.equal(inbox().unread, 2);
  read({}); assert.equal(inbox().unread, 2);
  read({ all: true }); assert.equal(inbox().unread, 0);
  assert.ok(inbox().items.every((row) => row.notification.readAt));
  mockPlatformApi("/api/auth/sign-out", { method: "POST" });
  assert.throws(inbox, /unauthorized/);
  assert.throws(() => read({ all: true }), /unauthorized/);
});

test("like groups combine distinct people only for the same world and local date; comments filter includes replies", () => {
  const items = inbox().items.map((item) => ({ ...item, notification: { ...item.notification, createdAt: "2026-10-18T12:00:00Z" } }));
  const groups = groupNotices(items);
  assert.equal(groups.length, 5);
  assert.equal(groups.find((row) => row.items[0].notification.type === "game_like")?.items.length, 3);
  assert.equal(groupNotices(items, "comments").length, 4);
  assert.equal(groupNotices(items, "unread").length, 3);
  const like = items.find((row) => row.notification.type === "game_like")!;
  assert.equal(groupNotices([like, { ...like, notification: { ...like.notification, id: "next_day", createdAt: "2026-10-19T12:00:00Z" } }]).length, 2);
  assert.equal(groupNotices([like, { ...like, notification: { ...like.notification, id: "other_world", gameId: "other" } }]).length, 2);
});

test("day sections use calendar dates across midnight and month boundaries", () => {
  const now = new Date(2026, 10, 1, 0, 10);
  assert.equal(noticeDay(new Date(2026, 10, 1, 0, 1).toISOString(), now), "Today");
  assert.equal(noticeDay(new Date(2026, 9, 31, 23, 59).toISOString(), now), "Yesterday");
  assert.equal(noticeDay(new Date(2026, 9, 30, 23, 59).toISOString(), now), "Earlier");
});

test("notifications redact private worlds, deleted comments, and internal world/actor fields", () => {
  const row = {
    notification: { id: "n", type: "game_comment", gameId: "w", commentId: "c", readAt: null, createdAt: "2026-10-18" },
    actor: { handle: "mira", displayName: "Mira", avatarUrl: null, bio: "private extras" },
    world: { id: "w", ownerId: "owner", visibility: "public", title: "A world", slug: "a-world", thumbnailUrl: "cover.jpg", artifactPrefix: "internal" },
    comment: { id: "c", gameId: "w", parentId: "root", body: "Hello", deletedAt: null },
  };
  const visible = notificationPreview(row, "viewer");
  assert.deepEqual(Object.keys(visible.world!), ["id", "title", "slug", "thumbnailUrl"]);
  assert.deepEqual(Object.keys(visible.actor!), ["handle", "displayName", "avatarUrl"]);
  assert.equal(visible.comment?.body, "Hello");
  assert.equal(noticePath(visible, true), "/worlds/w/a-world?comment=root&reply=1#comment-root");
  const hidden = notificationPreview({ ...row, world: { ...row.world, visibility: "private" } }, "viewer");
  assert.equal(hidden.world, null); assert.equal(hidden.comment, null); assert.equal(noticePath(hidden), null);
  const own = notificationPreview({ ...row, world: { ...row.world, visibility: "private" } }, "owner");
  assert.ok(own.world); assert.equal(own.comment, null);
  assert.equal(notificationPreview({ ...row, comment: { ...row.comment, deletedAt: new Date() } }, "viewer").comment, null);
  assert.equal(notificationPreview({ ...row, comment: { ...row.comment, gameId: "elsewhere" } }, "viewer").comment, null);
  assert.equal(notificationPreview({ ...row, world: null }, "viewer").world, null);
});
