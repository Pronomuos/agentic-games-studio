import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { GameCard, GameGridSkeleton } from "../components/GameCard";
import { api } from "../lib/api";
import type { Game } from "../types";
export function SearchPage() {
  const [params] = useSearchParams(); const query = params.get("q") ?? ""; const [items, setItems] = useState<Game[]>([]); const [loading, setLoading] = useState(true);
  useEffect(() => { setLoading(true); api<{ items: Game[] }>(`/api/search?q=${encodeURIComponent(query)}`).then((data) => setItems(data.items)).finally(() => setLoading(false)); }, [query]);
  return <div className="page"><div className="page-title"><span className="eyebrow">SEARCH</span><h1>Results for &ldquo;{query}&rdquo;</h1><p>{items.length ? `Games found: ${items.length}` : "Search by title, description, tags, and creators"}</p></div>{loading ? <GameGridSkeleton/> : items.length ? <div className="game-grid">{items.map((game) => <GameCard game={game} key={game.id}/>)}</div> : <div className="empty-state"><b>No results</b><p>Try another query or browse Trending.</p></div>}</div>;
}
