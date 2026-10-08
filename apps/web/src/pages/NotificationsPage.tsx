import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, timeAgo } from "../lib/api";
import { feedGamePath } from "../lib/feed-path";
import { PRODUCT_MARK, PRODUCT_NAME } from "../lib/brand";
type Notice = { notification: { id: string; type: string; gameId: string | null; readAt: string | null; createdAt: string }; actor: { handle: string; displayName: string; avatarUrl: string | null } | null };
export function NotificationsPage() {
  const [items, setItems] = useState<Notice[]>([]); useEffect(() => { void api<{ items: Notice[] }>("/api/notifications").then((result) => setItems(result.items)); }, []);
  const readAll = async () => { await api("/api/notifications", { method: "POST", body: JSON.stringify({ all: true }) }); setItems(items.map((item) => ({ ...item, notification: { ...item.notification, readAt: new Date().toISOString() } }))); };
  const text: Record<string, string> = {
    game_comment: "commented on your game",
    comment_reply: "replied to your comment",
    new_follower: "followed you",
    creator_published: "published a new game",
  };
  return <div className="page narrow-page"><div className="section-head"><div><span className="eyebrow">INBOX</span><h1>Notifications</h1></div><button className="secondary" onClick={readAll}>Mark all read</button></div><div className="notice-list">{items.length ? items.map((item) => <Link to={item.notification.gameId ? feedGamePath(item.notification.gameId) : item.actor ? `/@${item.actor.handle}` : "/"} className={`notice ${item.notification.readAt ? "" : "unread"}`} key={item.notification.id}><span className="mini-avatar">{item.actor?.avatarUrl ? <img src={item.actor.avatarUrl} alt=""/> : item.actor?.displayName.slice(0, 1) ?? PRODUCT_MARK}</span><span><b>{item.actor?.displayName ?? PRODUCT_NAME}</b> {text[item.notification.type] ?? "updated a project"}<small>{timeAgo(item.notification.createdAt)}</small></span></Link>) : <div className="empty-state"><b>All caught up</b><p>New comments, replies, and follows will show up here.</p></div>}</div></div>;
}
