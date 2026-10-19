import { useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icon";
import { timeAgo } from "../lib/api";
import { groupNotices, noticeDay, noticePath, type NoticeFilter, type NoticeGroup } from "../lib/notifications";
import { showToast } from "../lib/toast";
import { useNotifications } from "../state/notifications";

function NotificationRow({ group }: { group: NoticeGroup }) {
  const { markRead, marking } = useNotifications();
  const item = group.items[0];
  const { actor, world, comment, notification } = item;
  const actors = [...new Map(group.items.filter((row) => row.actor).map((row) => [row.actor!.handle, row.actor!])).values()];
  const actions: Record<string, string> = { game_comment: "commented on your world", comment_reply: "replied to your comment", game_like: "liked your world", new_follower: "followed you", creator_published: "shared a new world" };
  const action = actions[notification.type] ?? "sent you an update";
  const path = noticePath(item);
  const replyPath = noticePath(item, true);
  async function open(event: MouseEvent<HTMLAnchorElement>) {
    if (!group.unread || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    // Navigation remains available if the read update fails.
    if (!await markRead(group.items.map((row) => row.notification.id))) showToast("Couldn't mark this as read. Please try again.", "error");
  }
  const content = <>
    <span className="notification-actor">{actor?.avatarUrl ? <img src={actor.avatarUrl} alt="" /> : actor?.displayName.slice(0, 1) ?? <Icon name="bell" />}</span>
    <span className="notification-copy"><span className="notification-event"><strong>{actor?.displayName ?? "Someone"}</strong>{actors.length > 1 && <span> and {actors.length - 1} {actors.length === 2 ? "other" : "others"}</span>} {action}</span>
      {comment && <span className="notification-quote">“{comment.body}”</span>}
      <span className="notification-meta">{world?.title ?? (notification.gameId ? "World unavailable" : actor ? `@${actor.handle}` : "Flumen")}<span aria-hidden="true"> · </span><time dateTime={notification.createdAt}>{timeAgo(notification.createdAt)}</time></span>
      {actors.length > 1 && <span className="notification-people" aria-hidden="true">{actors.slice(0, 3).map((person) => <span key={person.handle}>{person.avatarUrl ? <img src={person.avatarUrl} alt="" /> : person.displayName.slice(0, 1)}</span>)}</span>}
    </span>
    {world && <span className="notification-cover">{world.thumbnailUrl ? <img src={world.thumbnailUrl} alt="" loading="lazy" /> : <Icon name="cube" />}</span>}
  </>;
  const isComment = ["game_comment", "comment_reply"].includes(notification.type);
  return <li className={`notification-row${group.unread ? " is-unread" : ""}`}>
    {path ? <Link className="notification-main" to={path} onClick={(event) => void open(event)}>{content}</Link> : <div className="notification-main">{content}</div>}
    {isComment && comment && replyPath && <Link className="notification-reply" to={notification.type === "game_comment" ? replyPath : path!} onClick={(event) => void open(event)}>{notification.type === "game_comment" ? "Reply" : "View conversation"}</Link>}
    {group.unread && <button className="notification-unread-dot" type="button" disabled={marking} aria-label={`Mark notification from ${actor?.displayName ?? "Someone"} as read`} onClick={() => { void markRead(group.items.map((row) => row.notification.id)).then((ok) => { if (!ok) showToast("Couldn't mark this as read. Please try again.", "error"); }); }} />}
  </li>;
}

export function NotificationsPage() {
  const { items, unread, hasMore, loading, error, marking, refresh, markRead } = useNotifications();
  const [filter, setFilter] = useState<NoticeFilter>("all");
  const groups = groupNotices(items, filter);
  const olderUnread = filter === "unread" && unread > 0 && hasMore;
  const sections = ["Today", "Yesterday", "Earlier"].map((day) => ({ day, groups: groups.filter((group) => noticeDay(group.items[0].notification.createdAt) === day) })).filter((section) => section.groups.length);
  async function readAll() { if (!await markRead()) showToast("Couldn't mark your notifications as read. Please try again.", "error"); }
  return <div className="notifications-page">
    <header className="notifications-heading"><div><h1>Notifications</h1><p>Little things from your worlds.</p></div><button type="button" disabled={!unread || marking || loading || error} onClick={() => void readAll()}>{marking ? "Marking as read…" : "Mark all as read"}</button></header>
    <div className="notifications-tabs" role="tablist" aria-label="Notification filters">{([['all', 'All'], ['unread', 'Unread'], ['comments', 'Comments']] as const).map(([value, label]) => <button key={value} type="button" id={`notifications-tab-${value}`} role="tab" aria-selected={filter === value} aria-controls="notifications-panel" tabIndex={filter === value ? 0 : -1} onClick={() => setFilter(value)} onKeyDown={(event) => {
      const values: NoticeFilter[] = ["all", "unread", "comments"];
      const index = values.indexOf(filter);
      const next = event.key === "ArrowRight" ? values[(index + 1) % 3] : event.key === "ArrowLeft" ? values[(index + 2) % 3] : event.key === "Home" ? "all" : event.key === "End" ? "comments" : null;
      if (next) { event.preventDefault(); setFilter(next); document.getElementById(`notifications-tab-${next}`)?.focus(); }
    }}>{label}{value === "unread" && unread > 0 && <span>{unread > 99 ? "99+" : unread}</span>}</button>)}</div>
    <div id="notifications-panel" role="tabpanel" aria-labelledby={`notifications-tab-${filter}`} aria-busy={loading}>
      {loading && !items.length ? <div className="notifications-loading" role="status">Loading notifications…</div> : error ? <div className="notifications-empty" role="alert"><Icon name="bell" /><h2>Couldn't load your notifications.</h2><p>Give it another try.</p><button type="button" className="world-button" onClick={() => void refresh()}>Try again</button></div> : !groups.length ? <div className="notifications-empty"><Icon name={filter === "unread" ? "check" : "bell"} /><h2>{olderUnread ? "Your recent notifications are read." : filter === "unread" ? "You're all caught up." : filter === "comments" ? "A little quiet here, for now." : "Your little inbox."}</h2><p>{olderUnread ? "There are older unread notifications. Use Mark all as read to clear your inbox." : filter === "comments" ? "Comments and replies on your worlds will appear here." : filter === "unread" ? "No unread notifications. Time to explore a little." : "New comments, replies, and little signs of appreciation will appear here."}</p>{filter === "unread" && <button type="button" className="world-button" onClick={() => setFilter("all")}>See all notifications</button>}</div> : <>{sections.map((section) => <section className="notification-section" key={section.day} aria-label={section.day}><h2>{section.day}</h2><ul>{section.groups.map((group) => <NotificationRow key={group.key} group={group} />)}</ul></section>)}<footer className="notifications-footer">{!unread && !hasMore ? <><Icon name="check" /><p>You're all caught up.</p></> : hasMore ? <p>Showing your 50 most recent notifications.</p> : <p>Small things. Shared with your people.</p>}</footer></>}
    </div>
  </div>;
}
