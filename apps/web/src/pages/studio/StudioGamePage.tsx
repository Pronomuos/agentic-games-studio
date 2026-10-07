import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../lib/api";

type Release = { id: string; createdAt: string };
type StudioGame = {
  id: string;
  title: string;
  slug: string;
  description: string;
  category: string;
  tags: string[];
  visibility: string;
  liveReleaseId: string | null;
  releases: Release[];
};

export function StudioGamePage() {
  const { gameId = "" } = useParams();
  const [game, setGame] = useState<StudioGame | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { void api<StudioGame>(`/api/studio/games/${gameId}`).then(setGame); }, [gameId]);
  if (!game) return <div className="page"><div className="empty-state">Loading game…</div></div>;

  const save = async () => {
    const updated = await api<Partial<StudioGame>>(`/api/studio/games/${gameId}`, {
      method: "PATCH",
      body: JSON.stringify({ title: game.title, description: game.description, category: game.category, tags: game.tags }),
    });
    setGame({ ...game, ...updated });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };
  const setVisibility = async (visibility: string) => {
    const updated = await api<Partial<StudioGame>>(`/api/studio/games/${gameId}`, { method: "PATCH", body: JSON.stringify({ visibility }) });
    setGame({ ...game, ...updated });
  };

  return (
    <div className="page studio-page">
      <Link className="back-link" to="/studio">← All games</Link>
      <div className="studio-heading">
        <div><span className="eyebrow">GAME DETAILS</span><h1>{game.title}</h1><p>ID {game.id}</p></div>
        {game.liveReleaseId && <Link className="secondary" to={`/?tab=new&game=${encodeURIComponent(game.id)}`}>Open in feed ↗</Link>}
      </div>
      <div className="studio-columns">
        <section className="studio-panel">
          <h2>Game card</h2>
          <label>Title<input value={game.title} onChange={(event) => setGame({ ...game, title: event.target.value })} /></label>
          <label>Description<textarea rows={7} value={game.description} onChange={(event) => setGame({ ...game, description: event.target.value })} /></label>
          <div className="form-grid">
            <label>Category<input value={game.category} onChange={(event) => setGame({ ...game, category: event.target.value })} /></label>
            <label>Tags<input value={game.tags.join(", ")} onChange={(event) => setGame({ ...game, tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean) })} /></label>
          </div>
          <button className="primary" onClick={save}>{saved ? "Saved ✓" : "Save"}</button>
        </section>
        <aside className="studio-panel">
          <h2>Publishing</h2>
          <p>Builds upload only via MCP/CLI. Here you manage the verified release.</p>
          <label>Visibility
            <select value={game.visibility} onChange={(event) => void setVisibility(event.target.value)}>
              <option value="private">Private</option>
              <option value="unlisted" disabled={!game.liveReleaseId}>Unlisted</option>
              <option value="public" disabled={!game.liveReleaseId}>Public</option>
            </select>
          </label>
          <div className="release-list">
            <h3>Release history</h3>
            {game.releases.map((release) => (
              <div key={release.id}>
                <span>{release.id.slice(-8)}</span><small>{new Date(release.createdAt).toLocaleString("en")}</small>
                {release.id !== game.liveReleaseId && <button onClick={async () => {
                  await api(`/api/studio/games/${gameId}/releases/restore`, { method: "POST", body: JSON.stringify({ releaseId: release.id, visibility: "public" }) });
                  location.reload();
                }}>Restore</button>}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
