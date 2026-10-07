import { useEffect, useMemo, useState } from "react";
import type { CatalogGameDto, GameCategory } from "@flumen/shared/browser";

const RECENT_GAMES_KEY = "flumen.recent-games";

const FILTERS: Array<{
  value: GameCategory | "all";
  label: string;
  glyph: string;
}> = [
  { value: "all", label: "All games", glyph: "✦" },
  { value: "arcade", label: "Arcade", glyph: "▲" },
  { value: "puzzle", label: "Puzzle", glyph: "◆" },
  { value: "multiplayer", label: "Together", glyph: "●●" },
];

const CATEGORY_LABELS: Record<GameCategory, string> = {
  arcade: "Arcade",
  puzzle: "Puzzle",
  multiplayer: "Multiplayer",
  other: "Indie",
};

function readRecentGameIds(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_GAMES_KEY) ?? "[]");
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string").slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

async function loadCatalog(
  apiUrl: string,
  signal: AbortSignal,
): Promise<CatalogGameDto[]> {
  if (import.meta.env.VITE_USE_MOCK_DATA === "true") {
    const { createMockCatalog } = await import("@flumen/mock-data");
    return createMockCatalog();
  }

  const response = await fetch(`${apiUrl}/games/catalog`, { signal });
  if (!response.ok) throw new Error("Catalog unavailable");
  return response.json() as Promise<CatalogGameDto[]>;
}

function GameArtwork({
  game,
  featured = false,
}: {
  game: CatalogGameDto;
  featured?: boolean;
}) {
  const artworkUrl = game.thumbnailUrl;
  const [showImage, setShowImage] = useState(Boolean(artworkUrl));

  useEffect(() => setShowImage(Boolean(artworkUrl)), [artworkUrl]);

  return (
    <div
      className={`game-art ${featured ? "game-art-featured" : ""}`}
      data-category={game.category}
      aria-hidden="true"
    >
      {showImage && artworkUrl ? (
        <img
          src={artworkUrl}
          alt=""
          loading={featured ? "eager" : "lazy"}
          onError={() => setShowImage(false)}
        />
      ) : (
        <div className="pixel-scene">
          <span className="pixel-cloud pixel-cloud-a" />
          <span className="pixel-cloud pixel-cloud-b" />
          <span className="pixel-star pixel-star-a">+</span>
          <span className="pixel-star pixel-star-b">+</span>
          <span className="pixel-world pixel-world-back" />
          <span className="pixel-world pixel-world-front" />
          <span className="pixel-hero">
            <i />
          </span>
        </div>
      )}
      <span className="art-shine" />
    </div>
  );
}

export function GamesCatalog({
  apiUrl,
  onCreate,
  onPlay,
}: {
  apiUrl: string;
  onCreate: () => void;
  onPlay: (gameId: string) => void;
}) {
  const [games, setGames] = useState<CatalogGameDto[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [recentGameIds, setRecentGameIds] = useState<string[]>(readRecentGameIds);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    void loadCatalog(apiUrl, controller.signal)
      .then(setGames)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setLoadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [apiUrl]);

  const filteredGames = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return games.filter((game) => {
      const matchesFilter = filter === "all" || game.category === filter;
      const matchesQuery =
        !normalizedQuery ||
        game.title.toLocaleLowerCase().includes(normalizedQuery) ||
        CATEGORY_LABELS[game.category].toLocaleLowerCase().includes(normalizedQuery);
      return matchesFilter && matchesQuery;
    });
  }, [filter, games, query]);

  const recentGames = recentGameIds
    .map((id) => games.find((game) => game.id === id))
    .filter((game): game is CatalogGameDto => Boolean(game));
  const featuredGame = filteredGames[0] ?? games[0] ?? null;

  function openGame(game: CatalogGameDto) {
    const nextRecentIds = [
      game.id,
      ...recentGameIds.filter((id) => id !== game.id),
    ].slice(0, 6);
    setRecentGameIds(nextRecentIds);
    try {
      localStorage.setItem(RECENT_GAMES_KEY, JSON.stringify(nextRecentIds));
    } catch {
      // Private browsing can disable storage; launching the game must still work.
    }
    onPlay(game.id);
  }

  return (
    <main className="catalog">
      <header className="arcade-header">
        <div className="brand-lockup" aria-label="Flumen Games">
          <span className="brand-sprite" aria-hidden="true">
            <i />
          </span>
          <span>
            <strong>FLUMEN</strong>
            <small>PLAY LAB</small>
          </span>
        </div>
        <button type="button" className="pixel-button create-button" onClick={onCreate}>
          <span aria-hidden="true">＋</span>
          Create
        </button>
      </header>
      <section className="catalog-intro">
        <p className="eyebrow">INSTANT GAMES · ZERO DOWNLOADS</p>
        <h1>Pick a world.<br />Press play.</h1>
        <label className="game-search">
          <span className="search-glyph" aria-hidden="true" />
          <span className="sr-only">Search games</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search the arcade..."
            autoComplete="off"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
              ×
            </button>
          )}
        </label>
      </section>

      {recentGames.length > 0 && !query && filter === "all" && (
        <section className="catalog-section recent-section">
          <div className="section-heading">
            <div>
              <span className="heading-kicker">BACK FOR MORE?</span>
              <h2>Continue playing</h2>
            </div>
            <span className="tiny-pixels" aria-hidden="true">■ ■ ■</span>
          </div>
          <div className="recent-games">
            {recentGames.map((game) => (
              <button
                type="button"
                className="recent-game"
                key={game.id}
                onClick={() => openGame(game)}
              >
                <GameArtwork game={game} />
                <span>{game.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!loading && featuredGame && !query && filter === "all" && (
        <section className="catalog-section featured-section">
          <div className="section-heading">
            <div>
              <span className="heading-kicker">THE PORTAL PICK</span>
              <h2>Featured world</h2>
            </div>
            <span className="featured-burst">NEW!</span>
          </div>
          <button
            type="button"
            className="featured-card"
            onClick={() => openGame(featuredGame)}
          >
            <GameArtwork game={featuredGame} featured />
            <span className="featured-copy">
              <span className="game-tag">{CATEGORY_LABELS[featuredGame.category]}</span>
              <strong>{featuredGame.title}</strong>
              <span className="featured-action">
                PLAY NOW <b aria-hidden="true">▶</b>
              </span>
            </span>
          </button>
        </section>
      )}

      <section className="catalog-section games-section">
        <div className="section-heading games-heading">
          <div>
            <span className="heading-kicker">CHOOSE YOUR QUEST</span>
            <h2>{query ? "Search results" : "Game cabinet"}</h2>
          </div>
          {!loading && <span className="game-count">{filteredGames.length}</span>}
        </div>

        <div className="catalog-filters" aria-label="Game categories">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`chip ${filter === item.value ? "active" : ""}`}
              onClick={() => setFilter(item.value)}
              aria-pressed={filter === item.value}
            >
              <span aria-hidden="true">{item.glyph}</span>
              {item.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="game-grid" aria-label="Loading games">
            {[0, 1, 2, 3].map((item) => (
              <div className="game-card game-card-skeleton" key={item} />
            ))}
          </div>
        ) : loadError ? (
          <div className="empty-cabinet">
            <span aria-hidden="true">!</span>
            <h3>The cabinet is offline</h3>
            <p>Try opening the arcade again in a moment.</p>
          </div>
        ) : filteredGames.length === 0 ? (
          <div className="empty-cabinet">
            <span aria-hidden="true">?</span>
            <h3>No worlds found</h3>
            <p>Try another title or switch the category.</p>
          </div>
        ) : (
          <div className="game-grid">
            {filteredGames.map((game, index) => (
              <button
                type="button"
                className={`game-card game-card-${(index % 4) + 1}`}
                key={game.id}
                onClick={() => openGame(game)}
              >
                <GameArtwork game={game} />
                <span className="game-card-copy">
                  <span className="game-card-title">{game.title}</span>
                  <span className="game-card-meta">
                    {CATEGORY_LABELS[game.category]}
                    <b aria-hidden="true">▶</b>
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <aside className="creator-callout">
        <span className="creator-bot" aria-hidden="true"><i /></span>
        <span>
          <small>GOT A GAME IN YOUR HEAD?</small>
          <strong>Build it with the Flumen bot.</strong>
        </span>
        <button type="button" className="pixel-button" onClick={onCreate}>
          Start
        </button>
      </aside>

      <footer className="arcade-footer">
        <span>FLUMEN GAMES</span>
        <span aria-hidden="true">· · ✦ · ·</span>
        <span>MADE IN TELEGRAM</span>
      </footer>
    </main>
  );
}
