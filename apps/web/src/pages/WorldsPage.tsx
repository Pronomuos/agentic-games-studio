import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { WorldGrid, WorldGridSkeleton } from "../components/worlds/WorldCard";
import { Icon } from "../components/Icon";
import { useWorldLibrary } from "../state/world-library";
import { useAuth } from "../state/auth";
import type { Game } from "../types";

const filters: Record<string, (world: Game) => boolean> = {
  "All": () => true,
  "Places": (world) => ["places", "atmosphere", "nature"].includes(world.category),
  "Objects": (world) => world.category === "objects",
  "Nature": (world) => world.category === "nature",
  "Experiments": (world) => world.category === "experiment" || world.tags.includes("experiment") || world.tags.includes("simple"),
  "Games": (world) => ["arcade", "puzzle", "multiplayer"].includes(world.category),
};

export function WorldsPage({ view = "explore" }: { view?: "explore" | "saved" }) {
  const [worlds, setWorlds] = useState<Game[]>([]);
  const [loading, setLoading] = useState(view !== "saved");
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState("All");
  const library = useWorldLibrary();
  const { session, loading: authLoading } = useAuth();
  useEffect(() => {
    if (view === "saved") { setLoading(false); return; }
    let active = true; setLoading(true); setError(false);
    api<{ items: Game[] }>("/api/feed?tab=new").then((value) => { if (active) setWorlds(value.items); }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [view, retry]);
  const available = view === "saved" ? library.worlds.filter((world) => world.visibility !== "private" || world.creator.id === session?.user.id) : worlds;
  const items = view === "saved" ? available : available.filter(filters[filter] ?? filters["All"]);
  return <div className="world-page world-discover-page">
    <div className="world-browse-heading"><h1>{view === "saved" ? "A little collection of discoveries." : "Explore"}</h1><p>{view === "saved" ? "Worlds you want to come back to. Saved on this device." : "Little worlds, and the stories behind them."}</p></div>
    {view !== "saved" && <div className="world-explore-filters" aria-label="World types">{Object.keys(filters).map((label) => <button type="button" key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>}

    {loading || authLoading ? <WorldGridSkeleton /> : error ? <div className="world-empty"><h2>Couldn't load these worlds.</h2><p>Give it another moment.</p><button type="button" className="world-button" onClick={() => setRetry(retry + 1)}>Try again</button></div> : items.length ? <WorldGrid worlds={items} showAuthor /> : <div className="world-empty"><Icon name={view === "saved" ? "bookmark" : "globe"} /><h2>{view === "saved" ? "Keep something you love." : "A little quiet here, for now."}</h2><p>{view === "saved" ? "Use the bookmark on a world preview to find it here later." : "Try a different category. Something curious might be waiting there."}</p><Link className="world-button" to="/explore" onClick={() => setFilter("All")}>Explore worlds<Icon name="arrow" /></Link></div>}
  </div>;
}
