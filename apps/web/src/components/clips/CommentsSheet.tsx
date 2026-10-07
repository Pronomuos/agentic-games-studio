import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CommentsPanelBody } from "./CommentsPanelBody";

const DISMISS_DRAG_PX = 100;

export function CommentsSheet({
  gameId,
  gameTitle,
  commentCount,
  open,
  onClose,
  onCountChange,
}: {
  gameId: string;
  gameTitle: string;
  commentCount: number;
  open: boolean;
  onClose: () => void;
  onCountChange?: (count: number) => void;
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
          <CommentsPanelBody
            gameId={gameId}
            gameTitle={gameTitle}
            commentCount={commentCount}
            onClose={onClose}
            onCountChange={onCountChange}
          />
        </div>
      </div>
    </div>
  );
}
