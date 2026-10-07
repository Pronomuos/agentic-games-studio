import { useEffect, useRef, useState, type PointerEvent } from "react";
import { fetchComments } from "../../lib/game-social";
import { formatCount } from "../../lib/api";
import type { Comment } from "../../types";
import { CommentsPanelBody } from "./CommentsPanelBody";

const DISMISS_DRAG_PX = 100;

export function CommentsDock({
  gameId,
  gameTitle,
  commentCount,
  onClose,
}: {
  gameId: string;
  gameTitle: string;
  commentCount: number;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="clip-comments-dock" aria-label={`Comments: ${gameTitle}`}>
      <div className="clip-comments-panel">
        <CommentsPanelBody gameId={gameId} gameTitle={gameTitle} commentCount={commentCount} onClose={onClose} layout="dock" />
      </div>
    </aside>
  );
}

export function CommentsSheet({
  gameId,
  gameTitle,
  commentCount,
  open,
  onClose,
}: {
  gameId: string;
  gameTitle: string;
  commentCount: number;
  open: boolean;
  onClose: () => void;
}) {
  const [dragOffset, setDragOffset] = useState(0);
  const [visible, setVisible] = useState(false);
  const dragRef = useRef<{ pointerY: number; startOffset: number } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setVisible(false);
      setDragOffset(0);
      return;
    }
    setVisible(true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const onDragStart = (event: PointerEvent<HTMLDivElement>) => {
    dragRef.current = { pointerY: event.clientY, startOffset: dragOffset };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onDragMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const delta = Math.max(0, event.clientY - dragRef.current.pointerY);
    setDragOffset(dragRef.current.startOffset + delta);
  };

  const onDragEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = null;
    if (dragOffset > DISMISS_DRAG_PX) onClose();
    else setDragOffset(0);
  };

  if (!open && !visible) return null;

  return (
    <div className={`clip-comments-backdrop ${open ? "open" : "closing"}`} onClick={onClose} role="presentation">
      <div
        ref={sheetRef}
        className="clip-comments-sheet"
        style={{ transform: `translateY(${dragOffset}px)` }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Comments"
      >
        <div
          className="clip-comments-drag-zone"
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          <span className="clip-comments-handle" aria-hidden="true" />
        </div>
        <div className="clip-comments-panel">
          <CommentsPanelBody gameId={gameId} gameTitle={gameTitle} commentCount={commentCount} onClose={onClose} layout="sheet" />
        </div>
      </div>
    </div>
  );
}

/** Teaser on feed slide — mobile / narrow only (desktop uses side dock). */
export function FeedCommentsTeaser({
  gameId,
  commentCount,
  active,
  onOpen,
  hidden,
}: {
  gameId: string;
  commentCount: number;
  active: boolean;
  onOpen: () => void;
  hidden?: boolean;
}) {
  const [preview, setPreview] = useState<Comment | null>(null);

  useEffect(() => {
    if (!active || hidden) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    void fetchComments(gameId, "top")
      .then((rows) => {
        if (!cancelled) setPreview(rows[0] ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [active, gameId, hidden]);

  if (hidden) return null;

  return (
    <button type="button" className="feed-comments-teaser" onClick={onOpen}>
      <span className="feed-comments-teaser-label">Comments · {formatCount(commentCount)}</span>
      {preview?.body ? (
        <span className="feed-comments-teaser-line">
          <b>@{preview.author.handle}</b> {preview.body.length > 72 ? `${preview.body.slice(0, 72)}…` : preview.body}
        </span>
      ) : (
        <span className="feed-comments-teaser-line muted">View and add a comment…</span>
      )}
    </button>
  );
}
