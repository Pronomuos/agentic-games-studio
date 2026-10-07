import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatCount } from "../../lib/api";
import { fetchComments, postComment } from "../../lib/game-social";
import { useAuth } from "../../state/auth";
import type { Comment } from "../../types";
import { CommentRow } from "../CommentRow";
import { FeedPanelHeader } from "./FeedPanelHeader";

export function CommentsPanelBody({
  gameId,
  gameTitle,
  commentCount,
  onClose,
  onCountChange,
}: {
  gameId: string;
  gameTitle: string;
  commentCount: number;
  onClose: () => void;
  onCountChange?: (count: number) => void;
}) {
  const { session, showAuth } = useAuth();
  const [comments, setComments] = useState<Comment[]>([]);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [displayCount, setDisplayCount] = useState(commentCount);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const countRef = useRef(commentCount);
  const pendingRequestRef = useRef<{ body: string; id: string } | null>(null);

  const incrementCount = () => {
    const next = countRef.current + 1;
    countRef.current = next;
    setDisplayCount(next);
    onCountChange?.(next);
  };

  useEffect(() => {
    countRef.current = commentCount;
    setDisplayCount(commentCount);
  }, [commentCount, gameId]);

  const loadComments = useCallback(() => fetchComments(gameId, sort).then(setComments), [gameId, sort]);

  useEffect(() => {
    setLoading(true);
    setError("");
    void loadComments()
      .catch(() => setError("Could not load comments."))
      .finally(() => setLoading(false));
  }, [gameId, sort, loadComments]);

  const sendComment = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return showAuth();
    const body = draft.trim();
    if (!body || sending) return;
    const pending = pendingRequestRef.current?.body === body
      ? pendingRequestRef.current
      : { body, id: crypto.randomUUID() };
    pendingRequestRef.current = pending;
    setSending(true);
    setError("");
    try {
      await postComment(gameId, body, undefined, pending.id);
      pendingRequestRef.current = null;
      setDraft("");
      incrementCount();
      await loadComments();
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      });
    } catch {
      setError("Could not post comment.");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <FeedPanelHeader title="Comments" count={formatCount(displayCount)} subtitle={gameTitle} onClose={onClose} />

      <div className="clip-comments-body feed-panel-body feed-panel-body--fill">
        <div className="clip-comments-sort feed-panel-ink-rule" role="tablist">
          <button type="button" role="tab" aria-selected={sort === "top"} className={sort === "top" ? "active" : ""} onClick={() => setSort("top")}>
            Top
          </button>
          <button type="button" role="tab" aria-selected={sort === "new"} className={sort === "new" ? "active" : ""} onClick={() => setSort("new")}>
            Newest
          </button>
        </div>

        <div className="clip-comments-scroll" ref={scrollRef}>
          {loading ? (
            <div className="clip-comments-empty">Loading comments…</div>
          ) : comments.length ? (
            comments.map((item) => (
              <CommentRow
                comment={item}
                gameId={gameId}
                reload={loadComments}
                onCreated={incrementCount}
                variant="clip"
                key={item.id}
              />
            ))
          ) : (
            <div className="clip-comments-empty">
              <b>No comments yet</b>
              <p>Be the first to comment.</p>
            </div>
          )}
        </div>
      </div>

      <form className="clip-comments-composer" onSubmit={sendComment}>
        <div className="clip-comments-composer-inner">
          <div className="mini-avatar clip-comments-avatar">{session?.user.name.slice(0, 1) ?? "?"}</div>
          <input
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (pendingRequestRef.current?.body !== e.target.value.trim()) pendingRequestRef.current = null;
            }}
            maxLength={2_000}
            placeholder={session ? "Add a comment…" : "Sign in to comment"}
            onFocus={() => !session && showAuth()}
            aria-label="Comment text"
          />
          <button type="submit" className="clip-comments-send" disabled={!draft.trim() || sending} aria-label="Send">
            ↑
          </button>
        </div>
        {error && <p className="comment-error clip-comments-error" role="alert">{error}</p>}
      </form>
    </>
  );
}
