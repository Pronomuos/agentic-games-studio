import { useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ClipCard } from "../components/clips/ClipCard";
import { ClipFeed } from "../components/clips/ClipFeed";
import { useDiscoverFeed } from "../hooks/useDiscoverFeed";
import { useAuth } from "../state/auth";
import { PRODUCT_NAME } from "../lib/brand";

const TAB_LABELS: Record<string, string> = {
  trending: "Feed",
  new: "Explore",
  following: "Following",
};

export function FeedPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const tab = ["trending", "new", "following"].includes(params.get("tab") ?? "") ? params.get("tab")! : "trending";
  const focusGameId = params.get("game");
  /** Explore is the only grid; opening a game switches to the same clip feed as For You. */
  const exploreGrid = tab === "new" && !focusGameId;
  const showClipFeed = !exploreGrid;

  const { session, showAuth } = useAuth();
  const { games, loading, loadingMore, error, loadMore } = useDiscoverFeed(tab);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showClipFeed) return;
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadMore, games.length, showClipFeed]);

  const openClip = (gameId: string) => {
    if (tab === "following" && !session) return showAuth();
    navigate(tab === "trending" ? `/?game=${gameId}` : `/?tab=${tab}&game=${gameId}`);
  };

  if (loading) {
    if (showClipFeed) {
      return (
        <div className="discover-shell discover-feed-page discover-feed-loading">
          <div className="empty-state">Loading…</div>
        </div>
      );
    }
    return (
      <div className="discover-shell discover-grid-shell">
        <header className="feed-grid-head">
          <h1>{TAB_LABELS[tab]}</h1>
        </header>
        <div className="feed-clip-grid feed-clip-grid-loading">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="feed-clip-card skeleton-player" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={`discover-shell ${showClipFeed ? "discover-feed-page" : "discover-grid-shell"}`}>
        <div className="empty-state">
          <b>{error === "auth" ? "Sign in required" : "Oops!"}</b>
          <p>{error === "auth" ? "Following is available after you sign in." : error}</p>
          {error === "auth" && (
            <button type="button" className="primary" onClick={() => showAuth()}>
              Sign in
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!games.length) {
    return (
      <div className={`discover-shell ${showClipFeed ? "discover-feed-page" : "discover-grid-shell"}`}>
        <div className="empty-state">
          <b>Nothing here yet</b>
          <p>{`Games will show up here once creators publish through ${PRODUCT_NAME} Creator Tools.`}</p>
        </div>
      </div>
    );
  }

  if (showClipFeed) {
    return (
      <ClipFeed
        games={games}
        tab={tab}
        initialGameId={focusGameId}
        variant="inline"
        loadMore={loadMore}
        loadingMore={loadingMore}
      />
    );
  }

  return (
    <div className="discover-shell discover-grid-shell">
      <header className="feed-grid-head">
        <div>
          <span className="eyebrow">EXPLORE</span>
          <h1>{TAB_LABELS[tab]}</h1>
          <p>Tap a game to open the full-screen player.</p>
        </div>
      </header>
      <div className="feed-clip-grid">
        {games.map((game) => (
          <ClipCard key={game.id} game={game} onOpen={() => openClip(game.id)} />
        ))}
      </div>
      <div ref={loadMoreRef} className="feed-grid-sentinel">
        {loadingMore ? "Loading more…" : ""}
      </div>
    </div>
  );
}
