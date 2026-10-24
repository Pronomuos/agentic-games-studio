import { worldPath } from "./worlds";

export type Notice = {
  notification: { id: string; type: string; gameId: string | null; commentId?: string | null; readAt: string | null; createdAt: string };
  actor: { handle: string; displayName: string; avatarUrl: string | null } | null;
  world: { id: string; slug: string; title: string; thumbnailUrl: string | null } | null;
  comment: { id: string; parentId: string | null; body: string } | null;
};
export type NoticeGroup = { key: string; items: Notice[]; unread: boolean };
export type NoticeFilter = "all" | "unread" | "comments";

export function noticeDay(value: string, now = new Date()) {
  const date = new Date(value);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
  if (date >= today) return "Today";
  if (date >= yesterday) return "Yesterday";
  return "Earlier";
}

export function groupNotices(items: Notice[], filter: NoticeFilter = "all") {
  const groups = new Map<string, NoticeGroup>();
  for (const item of [...items].sort((a, b) => b.notification.createdAt.localeCompare(a.notification.createdAt))) {
    const notice = item.notification;
    if (filter === "unread" && notice.readAt) continue;
    if (filter === "comments" && !["game_comment", "comment_reply"].includes(notice.type)) continue;
    const date = new Date(notice.createdAt).toLocaleDateString("en-CA");
    const key = notice.type === "game_like" ? `likes:${notice.gameId}:${date}` : notice.id;
    const existing = groups.get(key);
    if (existing) { existing.items.push(item); existing.unread ||= !notice.readAt; }
    else groups.set(key, { key, items: [item], unread: !notice.readAt });
  }
  return [...groups.values()];
}

export function noticePath(item: Notice, reply = false) {
  if (!item.world) return item.notification.gameId ? null : item.actor ? `/@${encodeURIComponent(item.actor.handle)}` : null;
  const path = worldPath(item.world);
  if (!item.comment) return path;
  const target = reply ? item.comment.parentId ?? item.comment.id : item.comment.id;
  const params = new URLSearchParams({ comment: target, ...(reply ? { reply: "1" } : {}) });
  return `${path}?${params}#comment-${encodeURIComponent(target)}`;
}
