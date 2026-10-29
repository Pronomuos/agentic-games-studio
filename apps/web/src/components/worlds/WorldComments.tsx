import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { fetchComments, fetchGameDetail, postComment } from "../../lib/game-social";
import { useAuth } from "../../state/auth";
import type { Comment } from "../../types";
import { CommentRow } from "../CommentRow";
import { Icon } from "../Icon";

export function WorldComments({ worldId, ownerId, initialCount, privateWorld = false, compact = false, conversationHref, onCountChange }: {
  worldId: string; ownerId: string; initialCount: number; privateWorld?: boolean; compact?: boolean; conversationHref?: string; onCountChange?: (count: number) => void;
}) {
  const { session, profile, showAuth } = useAuth();
  const { search, hash } = useLocation();
  const target = compact ? null : new URLSearchParams(search).get("comment");
  const replying = new URLSearchParams(search).get("reply") === "1";
  const visited = useRef("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [sort, setSort] = useState("new");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const [count, setCount] = useState(initialCount);
  useEffect(() => { onCountChange?.(count); }, [count, onCountChange]);
  const currentSort = useRef(sort);
  currentSort.current = sort;
  const request = useRef(0);
  const mounted = useRef(false);
  const pending = useRef<{ body: string; id: string } | null>(null);
  const reload = useCallback(async () => {
    const current = ++request.current;
    const [next, detail] = await Promise.all([fetchComments(worldId, currentSort.current), fetchGameDetail(worldId)]);
    if (!mounted.current || current !== request.current) return;
    setComments(next);
    setCount(detail.commentCount);
    setLoadError(false);
  }, [worldId]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; request.current++; };
  }, []);
  useEffect(() => {
    if (privateWorld) return;
    let active = true;
    setLoading(true); setLoadError(false);
    void reload().catch(() => { if (active) setLoadError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; request.current++; };
  }, [reload, privateWorld, session?.user.id, sort]);
  async function retry() {
    setLoading(true); setLoadError(false);
    try { await reload(); } catch { if (mounted.current) setLoadError(true); } finally { if (mounted.current) setLoading(false); }
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!session) return showAuth();
    const body = draft.trim();
    if (!body || sending) return;
    const current = pending.current?.body === body ? pending.current : { body, id: crypto.randomUUID() };
    pending.current = current;
    setSending(true); setSendError("");
    try {
      await postComment(worldId, body, undefined, current.id);
    } catch {
      if (mounted.current) { setSendError("Couldn't post your comment. Your text is safe — try again."); setSending(false); }
      return;
    }
    if (!mounted.current) return;
    pending.current = null; setDraft(""); setCount((value) => value + 1);
    try { await reload(); } catch { if (mounted.current) setLoadError(true); }
    finally { if (mounted.current) setSending(false); }
  }
  const avatar = profile?.avatarUrl ?? session?.user.image;
  useEffect(() => {
    if (!target || loading || loadError || privateWorld || visited.current === search) return;
    const element = document.getElementById(`comment-${target}`);
    if (!element) return;
    visited.current = search;
    const frame = requestAnimationFrame(() => {
      element.scrollIntoView({ block: "center" });
      if (!replying) element.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [target, search, replying, loading, loadError, privateWorld, comments]);
  useEffect(() => {
    if (!compact && hash === "#comments") document.getElementById("comments")?.scrollIntoView({ block: "start" });
  }, [compact, hash]);
  const composer = (<form className="world-comment-composer" onSubmit={send}>
        <span className="world-comment-avatar">{avatar ? <img src={avatar} alt="" /> : session?.user.name.slice(0, 1) ?? <Icon name="users" />}</span>
        <textarea rows={1} maxLength={2000} value={draft} onChange={(event) => { setDraft(event.target.value); if (pending.current?.body !== event.target.value.trim()) pending.current = null; }} placeholder={session ? "Leave a comment…" : "Sign in to leave a comment"} aria-label="Leave a comment" disabled={sending} />
        {session ? <button type="submit" className="world-button primary-world" disabled={sending || !draft.trim()}>{sending ? "Posting…" : "Post"}</button> : <button type="button" className="world-button primary-world" onClick={() => showAuth()}>Sign in</button>}
      </form>);
  return <section id={compact ? undefined : "comments"} className={`world-comments${compact ? " world-comments-compact" : ""}`} aria-labelledby={`world-comments-heading-${worldId}`}>
    <header className="world-comments-heading"><h2 id={`world-comments-heading-${worldId}`}>Comments{!privateWorld && <span>{count}</span>}</h2>{compact && conversationHref ? <Link className="world-conversation-link" to={conversationHref}>View conversation<Icon name="arrow" /></Link> : !privateWorld && <label className="world-comments-sort"><span className="world-sr-only">Sort comments</span><select aria-label="Sort comments" value={sort} onChange={(event) => setSort(event.target.value)}><option value="new">Newest</option><option value="top">Top comments</option></select></label>}</header>
    {privateWorld ? <div className="world-comments-private"><Icon name="lock" /><p>This creation is just for you. Comments will be available when you share it.</p></div> : <>
      {!compact && composer}
      {sendError && <p className="world-comments-error" role="alert">{sendError}</p>}
      <div className="world-comments-list" aria-busy={loading}>
        {!loading && !loadError && target && !comments.some((comment) => comment.id === target || comment.replies.some((reply) => reply.id === target)) && <p className="world-comments-status" role="status">This comment is no longer available. You can still join the conversation below.</p>}
        {loading ? <p className="world-comments-status" role="status">Loading comments…</p> : loadError ? <div className="world-comments-status" role="alert"><p>Couldn't load the comments.</p><button type="button" className="world-button" onClick={() => void retry()}>Try again</button></div> : comments.length ? (compact ? comments.slice(0, 2) : comments).map((comment) => <CommentRow key={comment.id} comment={comment} gameId={worldId} reload={reload} variant="world" ownerId={ownerId} autoReply={!!session && replying && comment.id === target && !!comment.body} />) : <div className="world-comments-status"><p>No comments yet. Leave the first comment.</p></div>}
      </div>
      {compact && composer}
    </>}
  </section>;
}
