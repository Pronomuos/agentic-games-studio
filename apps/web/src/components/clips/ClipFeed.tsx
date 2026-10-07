import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CommentsSheet } from "./CommentsSheet";
import { ClipSlide } from "./ClipSlide";
import { COMMENTS_DOCK_MIN_WIDTH, useMediaQuery } from "../../hooks/useMediaQuery";
import type { Game } from "../../types";

function feedSearchParams(tab: string, gameId: string) {
  const next = new URLSearchParams();
  if (tab !== "trending") next.set("tab", tab);
  next.set("game", gameId);
  return next;
}

export function ClipFeed({
  games,
  tab,
  initialGameId = null,
  variant = "inline",
  loadMore,
  loadingMore,
  loadMoreSlot,
}: {
  games: Game[];
  tab: string;
  initialGameId?: string | null;
  variant?: "inline" | "overlay";
  loadMore?: () => void;
  loadingMore?: boolean;
  loadMoreSlot?: ReactNode;
}) {
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const wideDock = useMediaQuery(COMMENTS_DOCK_MIN_WIDTH);
  const feedRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<(HTMLElement | null)[]>([]);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const initialIndex = initialGameId ? Math.max(0, games.findIndex((g) => g.id === initialGameId)) : 0;
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [commentsGame, setCommentsGame] = useState<Game | null>(null);

  const isOverlay = variant === "overlay";

  const close = useCallback(() => {
    navigate(tab === "trending" ? "/" : `/?tab=${tab}`, { replace: true });
  }, [navigate, tab]);

  const toggleComments = useCallback((game: Game) => {
    setCommentsGame((current) => (current?.id === game.id ? null : game));
  }, []);

  useEffect(() => {
    if (!isOverlay) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOverlay]);

  useEffect(() => {
    if (!isOverlay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, isOverlay]);

  useEffect(() => {
    if (!initialGameId) return;
    const index = games.findIndex((g) => g.id === initialGameId);
    if (index < 0) return;
    setActiveIndex(index);
    requestAnimationFrame(() => {
      slideRefs.current[index]?.scrollIntoView({ behavior: "auto" });
    });
  }, [initialGameId, games]);

  useEffect(() => {
    if (!wideDock || !commentsGame) return;
    const active = games[activeIndex];
    if (active && active.id !== commentsGame.id) setCommentsGame(active);
  }, [activeIndex, games, wideDock, commentsGame]);

  useEffect(() => {
    const root = feedRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        let best: { index: number; ratio: number } | null = null;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = Number((entry.target as HTMLElement).dataset.index);
          if (Number.isNaN(index)) continue;
          if (!best || entry.intersectionRatio > best.ratio) best = { index, ratio: entry.intersectionRatio };
        }
        if (best && best.ratio >= 0.5) {
          setActiveIndex(best.index);
          const game = games[best.index];
          if (game) setParams(feedSearchParams(tab, game.id), { replace: true });
        }
      },
      { root, threshold: [0.5, 0.75] },
    );
    slideRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, [games.length, games, setParams, tab]);

  useEffect(() => {
    if (!loadMore) return;
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { root: feedRef.current, rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadMore, games.length]);

  const dockOpen = Boolean(wideDock && commentsGame);

  const scrollClass = isOverlay ? "clip-feed-scroll" : "discover-feed";
  const wrapClass = isOverlay
    ? `clip-feed-overlay ${dockOpen ? "clip-feed-docked" : ""}`
    : `discover-shell discover-feed-page ${dockOpen ? "discover-feed-docked" : ""}`;

  const slideWrapClass = (game: Game) => {
    const docked = dockOpen && commentsGame?.id === game.id;
    if (isOverlay) {
      return `feed-slide-wrap clip-feed-slide ${docked ? "feed-slide-wrap-dock" : ""}`;
    }
    return `feed-slide-wrap ${docked ? "feed-slide-wrap-dock" : ""}`;
  };

  return (
    <div
      className={wrapClass}
      role={isOverlay ? "dialog" : undefined}
      aria-modal={isOverlay ? true : undefined}
      aria-label={isOverlay ? "Full-screen game player" : undefined}
    >
      {isOverlay && (
        <button type="button" className="clip-feed-close" onClick={close} aria-label="Close">
          ×
        </button>
      )}
      <div className={scrollClass} ref={feedRef}>
        {games.map((game, index) => (
          <div
            key={game.id}
            className={slideWrapClass(game)}
            data-index={index}
            ref={(el) => {
              slideRefs.current[index] = el;
            }}
          >
            <ClipSlide
              game={game}
              active={index === activeIndex}
              prefetch={Math.abs(index - activeIndex) <= 1}
              wideLayout={wideDock}
              commentsOpen={commentsGame?.id === game.id}
              hideCommentsTeaser={wideDock}
              onOpenComments={() => toggleComments(game)}
              onCloseComments={() => setCommentsGame(null)}
            />
          </div>
        ))}
        {loadMore && (
          <div ref={loadMoreRef} className="feed-loading-more">
            {loadingMore ? "Loading more…" : loadMoreSlot ?? ""}
          </div>
        )}
      </div>
      {!wideDock && commentsGame && (
        <CommentsSheet
          gameId={commentsGame.id}
          gameTitle={commentsGame.title}
          commentCount={commentsGame.commentCount}
          open
          onClose={() => setCommentsGame(null)}
        />
      )}
    </div>
  );
}
