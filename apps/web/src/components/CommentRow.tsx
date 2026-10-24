import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./Icon";
import { timeAgo } from "../lib/api";
import { deleteComment, editComment, postComment, toggleCommentLike } from "../lib/game-social";
import { useAuth } from "../state/auth";
import type { Comment } from "../types";

export function CommentRow({
  comment,
  gameId,
  reload,
  onCreated,
  reply = false,
  variant = "default",
  ownerId,
  autoReply = false,
}: {
  comment: Comment;
  gameId: string;
  reload: () => Promise<void>;
  onCreated?: () => void;
  reply?: boolean;
  variant?: "default" | "clip" | "world";
  ownerId?: string;
  autoReply?: boolean;
}) {
  const { session, profile, showAuth } = useAuth();
  const [answering, setAnswering] = useState(autoReply);
  useEffect(() => { if (autoReply) setAnswering(true); }, [autoReply]);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(comment.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pendingReplyRef = useRef<{ body: string; id: string } | null>(null);
  const ownsComment = profile?.userId === comment.userId || session?.user.id === comment.userId;

  const like = async () => {
    if (!session) return showAuth();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await toggleCommentLike(comment.id, comment.liked);
      await reload();
    } catch {
      setError("Could not update like.");
    } finally {
      setBusy(false);
    }
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return showAuth();
    const body = text.trim();
    if (!body || busy) return;
    const pending = pendingReplyRef.current?.body === body
      ? pendingReplyRef.current
      : { body, id: crypto.randomUUID() };
    pendingReplyRef.current = pending;
    setBusy(true);
    setError("");
    try {
      await postComment(gameId, body, comment.id, pending.id);
      pendingReplyRef.current = null;
      setText("");
      setAnswering(false);
      onCreated?.();
      await reload();
    } catch {
      setError("Could not post reply.");
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
    const body = editText.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    try {
      await editComment(comment.id, body);
      setEditing(false);
      await reload();
    } catch {
      setError("Could not edit comment.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy || !window.confirm("Delete this comment? Replies will remain visible.")) return;
    setBusy(true);
    setError("");
    try {
      await deleteComment(comment.id);
      await reload();
    } catch {
      setError("Could not delete comment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div id={variant === "world" ? `comment-${comment.id}` : undefined} tabIndex={variant === "world" ? -1 : undefined} className={`comment ${reply ? "reply" : ""} ${variant === "clip" ? "comment-clip" : variant === "world" ? "comment-world" : ""}`}>
      <span className="mini-avatar">
        {comment.author.avatarUrl ? <img src={comment.author.avatarUrl} alt="" /> : comment.author.displayName.slice(0, 1)}
      </span>
      <div className="comment-body">
        <div>
          {variant === "world" ? <Link className="world-comment-author" to={`/@${comment.author.handle}`}>{comment.author.displayName}</Link> : <b>@{comment.author.handle}</b>}
          {variant === "world" && comment.userId === ownerId && <span className="world-comment-author-badge">Author</span>}
          <small>{timeAgo(comment.createdAt)}</small>
          {comment.editedAt && !comment.deletedAt && <small>(edited)</small>}
        </div>
        {editing ? (
          <form className="comment-edit-form" onSubmit={saveEdit}>
            {variant === "world" ? <textarea autoFocus rows={2} maxLength={2_000} value={editText} onChange={(event) => setEditText(event.target.value)} aria-label="Edit comment" /> : <input autoFocus maxLength={2_000} value={editText} onChange={(event) => setEditText(event.target.value)} aria-label="Edit comment" />}
            <button type="submit" disabled={!editText.trim() || busy}>Save</button>
            <button type="button" onClick={() => { setEditing(false); setEditText(comment.body ?? ""); }}>Cancel</button>
          </form>
        ) : (
          <p>{comment.body ?? <i>Comment removed</i>}</p>
        )}
        {comment.body && (
          <div className="comment-actions">
            <button type="button" className={comment.liked ? "active" : ""} onClick={like} disabled={busy} aria-label={comment.liked ? "Unlike comment" : "Like comment"} aria-pressed={comment.liked}>
              {variant === "world" ? <Icon name="heart" /> : "♥"} {comment.likeCount || ""}
            </button>
            {!reply && (
              <button type="button" onClick={() => (session ? setAnswering(!answering) : showAuth())} disabled={busy} aria-expanded={answering}>Reply</button>
            )}
            {ownsComment && !editing && <button type="button" onClick={() => setEditing(true)} disabled={busy}>Edit</button>}
            {ownsComment && <button type="button" className="comment-delete" onClick={remove} disabled={busy}>Delete</button>}
          </div>
        )}
        {answering && (
          <form className="reply-form" onSubmit={send}>
            {variant === "world" ? <textarea autoFocus rows={2} maxLength={2_000} value={text} onChange={(event) => { setText(event.target.value); if (pendingReplyRef.current?.body !== event.target.value.trim()) pendingReplyRef.current = null; }} placeholder="Your reply" aria-label={`Reply to ${comment.author.displayName}`} /> : <input
              autoFocus
              maxLength={2_000}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (pendingReplyRef.current?.body !== e.target.value.trim()) pendingReplyRef.current = null;
              }}
              placeholder="Your reply"
            />}
            <button disabled={!text.trim() || busy}>Reply</button>
            <button type="button" onClick={() => { setAnswering(false); setText(""); }}>Cancel</button>
          </form>
        )}
        {error && <p className="comment-error" role="alert">{error}</p>}
        {comment.replies?.map((item) => (
          <CommentRow comment={item} gameId={gameId} reload={reload} onCreated={onCreated} reply variant={variant} ownerId={ownerId} key={item.id} />
        ))}
      </div>
    </div>
  );
}
