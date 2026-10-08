import assert from "node:assert/strict";
import test from "node:test";
import { mockPlatformApi } from "../packages/mock_data/src/platform/mock-api.js";
import type { Comment } from "../packages/mock_data/src/platform/types.js";

const gameId = "mock-crystal-link";
const commentsPath = `/api/games/${gameId}/comments`;

function request<T>(path: string, method = "GET", body?: Record<string, unknown>) {
  return mockPlatformApi<T>(path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test("comment threads preserve one reply level and idempotent creation", () => {
  const seeded = request<Comment[]>(commentsPath)!;
  assert.ok(seeded.length > 0);
  assert.equal(seeded[0].replies[0]?.parentId, seeded[0].id);

  const created = request<Comment>(commentsPath, "POST", {
    body: "A new root comment",
    clientRequestId: "comment-flow-root",
  })!;
  const replay = request<Comment>(commentsPath, "POST", {
    body: "A new root comment",
    clientRequestId: "comment-flow-root",
  })!;
  assert.equal(replay.id, created.id);
  assert.throws(() => request(commentsPath, "POST", {
    body: "Different payload",
    clientRequestId: "comment-flow-root",
  }), /idempotency_conflict/);

  const reply = request<Comment>(commentsPath, "POST", {
    body: "Nested once",
    parentId: created.id,
    clientRequestId: "comment-flow-reply",
  })!;
  const thread = request<Comment[]>(commentsPath)!.find((comment) => comment.id === created.id)!;
  assert.equal(thread.replyCount, 1);
  assert.equal(thread.replies[0]?.id, reply.id);
  assert.equal(thread.replies[0]?.parentId, created.id);
  assert.equal(request<Comment[]>(commentsPath)!.some((comment) => comment.id === reply.id), false);
  assert.throws(() => request(commentsPath, "POST", {
    body: "Third level is forbidden",
    parentId: reply.id,
    clientRequestId: "comment-flow-too-deep",
  }), /invalid_parent/);
});

test("comment likes, edits and soft deletion are idempotent", () => {
  const root = request<Comment>(commentsPath, "POST", {
    body: "Comment to manage",
    clientRequestId: "comment-management-root",
  })!;
  request<Comment>(commentsPath, "POST", {
    body: "Reply that must survive deletion",
    parentId: root.id,
    clientRequestId: "comment-management-reply",
  });
  const liked = request<{ liked: boolean; likeCount: number }>(`/api/comments/${root.id}/like`, "PUT")!;
  const likedAgain = request<{ liked: boolean; likeCount: number }>(`/api/comments/${root.id}/like`, "PUT")!;
  assert.equal(liked.liked, true);
  assert.equal(likedAgain.likeCount, liked.likeCount);

  const unliked = request<{ liked: boolean; likeCount: number }>(`/api/comments/${root.id}/like`, "DELETE")!;
  const unlikedAgain = request<{ liked: boolean; likeCount: number }>(`/api/comments/${root.id}/like`, "DELETE")!;
  assert.equal(unliked.liked, false);
  assert.equal(unlikedAgain.likeCount, unliked.likeCount);

  const edited = request<Comment>(`/api/comments/${root.id}`, "PATCH", { body: "Edited root comment" })!;
  assert.equal(edited.body, "Edited root comment");
  assert.ok(edited.editedAt);

  assert.deepEqual(request(`/api/comments/${root.id}`, "DELETE"), { deleted: true });
  const deletedThread = request<Comment[]>(commentsPath)!.find((comment) => comment.id === root.id)!;
  assert.equal(deletedThread.body, null);
  assert.equal(deletedThread.replies.length, 1);
  assert.throws(() => request(`/api/comments/${root.id}`, "DELETE"), /not_found/);
  assert.throws(() => request(`/api/comments/${root.id}/like`, "PUT"), /not_found/);
  assert.throws(() => request("/api/comments/comment_missing/like", "PUT"), /not_found/);
});
