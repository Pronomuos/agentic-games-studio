import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { WorldGrid, WorldGridSkeleton } from "../components/worlds/WorldCard";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import type { Creator, Game } from "../types";
type Person = Creator & { bio: string };
type Results = { items: Game[]; people: Person[]; nextCursor: string | null; peopleNextCursor: string | null };
const empty: Results = { items: [], people: [], nextCursor: null, peopleNextCursor: null };
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const query = (params.get("q") ?? "").trim().slice(0, 100);
  const tab = ["all", "worlds", "people"].includes(params.get("type") ?? "") ? params.get("type")! : "all";
  const [result, setResult] = useState<Results>(empty);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [more, setMore] = useState(false);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setResult(empty); setError(false); setMoreError(""); setMore(false);
    if (!query) { setLoading(false); return; }
    setLoading(true);
    api<Results>(`/api/search?q=${encodeURIComponent(query)}`).then((data) => { if (current === generation.current) setResult({ ...empty, ...data }); }).catch(() => { if (current === generation.current) setError(true); }).finally(() => { if (current === generation.current) setLoading(false); });
    return () => { generation.current++; };
  }, [query, retry]);
  async function loadMore(kind: "worlds" | "people") {
    const cursor = kind === "worlds" ? result.nextCursor : result.peopleNextCursor;
    if (!cursor || more) return;
    const current = generation.current; setMore(true); setMoreError("");
    try {
      const data = await api<Results>(`/api/search?q=${encodeURIComponent(query)}&${kind === "worlds" ? "cursor" : "peopleCursor"}=${encodeURIComponent(cursor)}`);
      if (current !== generation.current) return;
      setResult((previous) => kind === "worlds" ? { ...previous, items: [...new Map([...previous.items, ...data.items].map((item) => [item.id, item])).values()], nextCursor: data.nextCursor } : { ...previous, people: [...new Map([...previous.people, ...data.people].map((item) => [item.id, item])).values()], peopleNextCursor: data.peopleNextCursor });
    } catch { if (current === generation.current) setMoreError("Couldn't load more results. Please try again."); }
    finally { if (current === generation.current) setMore(false); }
  }
  function choose(value: string) { setParams({ ...(query ? { q: query } : {}), ...(value === "all" ? {} : { type: value }) }); }
  const showPeople = tab !== "worlds" && result.people.length > 0;
  const showWorlds = tab !== "people" && result.items.length > 0;
  return <div className="world-page world-search-page">
    <header className="world-search-heading"><h1>{query ? <>Results for “{query}”</> : "Find your next little discovery."}</h1>{!query && <p>Search for a world, an idea, or someone who made it.</p>}</header>
    <div className="world-search-tabs" role="tablist" aria-label="Search results">{[["all", "All"], ["worlds", "Worlds"], ["people", "People"]].map(([value, label], index) => <button key={value} type="button" id={`search-tab-${value}`} role="tab" aria-selected={tab === value} aria-controls="search-results" tabIndex={tab === value ? 0 : -1} onClick={() => choose(value)} onKeyDown={(event) => {
      const values = ["all", "worlds", "people"];
      const next = event.key === "ArrowRight" ? values[(index + 1) % 3] : event.key === "ArrowLeft" ? values[(index + 2) % 3] : event.key === "Home" ? values[0] : event.key === "End" ? values[2] : null;
      if (next) { event.preventDefault(); choose(next); document.getElementById(`search-tab-${next}`)?.focus(); }
    }}>{label}</button>)}</div>
    <div id="search-results" role="tabpanel" aria-labelledby={`search-tab-${tab}`} aria-busy={loading}>
      {loading ? <WorldGridSkeleton /> : error ? <div className="world-empty" role="alert"><Icon name="search" /><h2>Couldn't load your results.</h2><p>Your search is still here.</p><button type="button" className="world-button" onClick={() => setRetry(retry + 1)}>Try again</button></div> : <>
        {showPeople && <section className="world-search-people" aria-labelledby="search-people-heading"><h2 id="search-people-heading">People</h2><div>{result.people.map((person) => <article className="world-search-person" key={person.id}><Link className="world-search-person-main" to={`/@${person.handle}`}><span className="world-person-avatar">{person.avatarUrl ? <img src={person.avatarUrl} alt="" /> : person.displayName.slice(0, 1)}</span><span><strong>{person.displayName}</strong><small>@{person.handle}</small><p>{person.bio}</p></span></Link><Link className="world-button" to={`/@${person.handle}`}>View profile</Link></article>)}</div>{result.peopleNextCursor && <button className="world-button world-search-more" type="button" disabled={more} onClick={() => void loadMore("people")}>{more ? "Loading…" : "More people"}</button>}</section>}
        {showWorlds && <section className="world-search-worlds" aria-labelledby="search-worlds-heading"><h2 id="search-worlds-heading">Worlds</h2><WorldGrid worlds={result.items} showAuthor />{result.nextCursor && <button className="world-button world-search-more" type="button" disabled={more} onClick={() => void loadMore("worlds")}>{more ? "Loading…" : "More worlds"}</button>}</section>}
        {!showPeople && !showWorlds && <div className="world-empty"><Icon name="search" /><h2>{query ? `No ${tab === "all" ? "results" : tab} found.` : "A little curiosity goes a long way."}</h2><p>{query ? "Try another name, idea, or description." : "Use the search above to find worlds and people."}</p></div>}
        {moreError && <p className="world-form-error" role="alert">{moreError}</p>}
      </>}
    </div>
  </div>;
}
