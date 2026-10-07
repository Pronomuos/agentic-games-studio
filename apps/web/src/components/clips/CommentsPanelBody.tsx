import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatCount } from "../../lib/api";
import { fetchComments, postComment } from "../../lib/game-social";
import { useAuth } from "../../state/auth";
import type { Comment } from "../../types";
import { CommentRow } from "../CommentRow";

export function CommentsPanelBody({
  gameId,
  gameTitle,
  commentCount,
  onClose,
  layout,
}: {
  gameId: string;
  gameTitle: string;
  commentCount: number;
  onClose: () => void;
  layout: "dock" | "sheet";
}) {
  const { session, showAuth } = useAuth();
  const [comments, setComments] = useState<Comment[]>([]);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadComments = useCallback(() => fetchComments(gameId, sort).then(setComments), [gameId, sort]);

  useEffect(() => {
    setLoading(true);
    void loadComments().finally(() => setLoading(false));
  }, [gameId, sort, loadComments]);

  const sendComment = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return showAuth();
    if (!draft.trim()) return;
    await postComment(gameId, draft.trim());
    setDraft("");
    await loadComments();
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    });
  };

  return (
    <>
      <header className="clip-comments-header">
        <div className="clip-comments-title">
          <h2>Comments</h2>
          <span>{formatCount(commentCount)}</span>
        </div>
        <button type="button" className="clip-comments-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      {layout === "dock" ? null : <p className="clip-comments-game">{gameTitle}</p>}

      <div className="clip-comments-sort" role="tablist">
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
            <CommentRow comment={item} gameId={gameId} reload={loadComments} variant="clip" key={item.id} />
          ))
        ) : (
          <div className="clip-comments-empty">
            <b>No comments yet</b>
            <p>Be the first to comment.</p>
          </div>
        )}
      </div>

      <form className="clip-comments-composer" onSubmit={sendComment}>
        <div className="clip-comments-composer-inner">
          <div className="mini-avatar clip-comments-avatar">{session?.user.name.slice(0, 1) ?? "?"}</div>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={session ? "Add a comment…" : "Sign in to comment"}
            onFocus={() => !session && showAuth()}
            aria-label="Comment text"
          />
          <button type="submit" className="clip-comments-send" disabled={!draft.trim()} aria-label="Send">
            ↑
          </button>
        </div>
      </form>
    </>
  );
}
