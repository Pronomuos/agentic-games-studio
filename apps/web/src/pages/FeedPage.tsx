import { useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ClipCard } from "../components/clips/ClipCard";
import { ClipFeed } from "../components/clips/ClipFeed";
import { normalizeFeedTab, useDiscoverFeed } from "../hooks/useDiscoverFeed";
import { useAuth } from "../state/auth";
import { PRODUCT_NAME } from "../lib/brand";
import { isMockDataEnabled } from "../lib/mock-mode";

const TAB_LABELS: Record<string, string> = {
  trending: "Feed",
  new: "Explore",
  saved: "Saved",
};

export function FeedPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const tab = normalizeFeedTab(params.get("tab"));
  const focusGameId = params.get("game");

  useEffect(() => {
    if (params.get("tab") === "following") {
      const next = new URLSearchParams(params);
      next.set("tab", "saved");
      navigate({ search: next.toString() }, { replace: true });
    }
  }, [navigate, params]);
  /** Explore & Saved use the card grid until a game is opened (then clip feed). */
  const gridBrowse = (tab === "new" || tab === "saved") && !focusGameId;
  const showClipFeed = !gridBrowse;

  const { showAuth } = useAuth();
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
          <p>{error === "auth" ? "Sign in to view this feed." : error}</p>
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
          <b>{tab === "saved" ? "No saved games yet" : "Nothing here yet"}</b>
          <p>
            {tab === "saved"
              ? "Tap Save on a game in the feed to bookmark it here."
              : `Games will show up here once creators publish through ${PRODUCT_NAME} Creator Tools.`}
          </p>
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
          <span className="eyebrow">{tab === "saved" ? "SAVED" : "EXPLORE"}</span>
          <h1>{TAB_LABELS[tab]}</h1>
          <p>
            {tab === "saved"
              ? "Games you bookmarked from the feed."
              : isMockDataEnabled()
                ? "Cards use local builds from your machine — open the feed and tap Play."
                : "Tap a game to open the full-screen player."}
          </p>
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
