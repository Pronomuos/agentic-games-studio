import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { GameCard, GameGridSkeleton } from "../components/GameCard";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import type { Game } from "../types";

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const [draft, setDraft] = useState(query);
  const [items, setItems] = useState<Game[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => setDraft(query), [query]);
  useEffect(() => {
    setLoading(true);
    api<{ items: Game[] }>(`/api/search?q=${encodeURIComponent(query)}`)
      .then((data) => setItems(data.items))
      .finally(() => setLoading(false));
  }, [query]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = draft.trim();
    setParams(next ? { q: next } : {});
  };

  return (
    <div className="page search-page">
      <form className="search-page-form" onSubmit={submit}>
        <Icon name="search" />
        <input
          aria-label="Search games and creators"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Find a game or creator"
        />
        <button type="submit">Search</button>
      </form>
      <div className="page-title">
        <span className="eyebrow">SEARCH</span>
        <h1>{query ? <>Results for &ldquo;{query}&rdquo;</> : "Find your next game"}</h1>
        <p>{items.length ? `Games found: ${items.length}` : "Search by title, description, and creators"}</p>
      </div>
      {loading ? (
        <GameGridSkeleton />
      ) : items.length ? (
        <div className="game-grid">{items.map((game) => <GameCard game={game} key={game.id} />)}</div>
      ) : (
        <div className="empty-state">
          <b>No results</b>
          <p>{query ? "Try another query or browse Trending." : "Type a game, genre, or creator above."}</p>
        </div>
      )}
    </div>
  );
}
