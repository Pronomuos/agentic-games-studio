import { useState } from "react";
import { Link } from "react-router-dom";
import { useWorldFeed } from "../state/world-feed";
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
  const { worlds, loading, error, retry, hasMore, more, moreError, loadMore } = useWorldFeed(view !== "saved");
  const [filter, setFilter] = useState("All");
  const library = useWorldLibrary();
  const { profile, loading: authLoading } = useAuth();
  const available = view === "saved" ? library.worlds.filter((world) => world.visibility !== "private" || world.creator.id === profile?.userId) : worlds;
  const items = view === "saved" ? available : available.filter(filters[filter] ?? filters["All"]);
  return <div className="world-page world-discover-page">
    <div className="world-browse-heading"><h1>{view === "saved" ? "Saved creations" : "Explore"}</h1><p>{view === "saved" ? "Your saved creations. Saved on this device." : "Discover creations and open them in your browser."}</p></div>
    {view !== "saved" && <div className="world-explore-filters" aria-label="Creation types">{Object.keys(filters).map((label) => <button type="button" key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>}

    {loading || authLoading ? <WorldGridSkeleton /> : error ? <div className="world-empty"><h2>Couldn't load these creations.</h2><p>Please try again.</p><button type="button" className="world-button" onClick={retry}>Try again</button></div> : items.length ? <WorldGrid worlds={items} showAuthor /> : <div className="world-empty"><Icon name={view === "saved" ? "bookmark" : "globe"} /><h2>{view === "saved" ? "No saved creations yet." : "No creations found."}</h2><p>{view === "saved" ? "Use the bookmark on a creation preview to find it here later." : "Try a different category."}</p><Link className="world-button" to="/explore" onClick={() => setFilter("All")}>Explore creations<Icon name="arrow" /></Link></div>}
    {moreError && <p className="world-form-error" role="alert">Couldn't load more creations. Please try again.</p>}
    {view !== "saved" && !loading && !error && hasMore && <button type="button" className="world-button world-feed-more" disabled={more} onClick={() => void loadMore()}>{more ? "Loading…" : moreError ? "Try again" : "More creations"}</button>}
  </div>;
}
