import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../lib/api";

type StudioGame = {
  id: string;
  title: string;
  description: string;
  liveReleaseId: string | null;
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
      body: JSON.stringify({ title: game.title, description: game.description }),
    });
    setGame({ ...game, ...updated });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  return (
    <div className="page studio-page">
      <Link className="back-link" to="/studio">← All games</Link>
      <div className="studio-heading">
        <div><span className="eyebrow">GAME DETAILS</span><h1>{game.title}</h1></div>
        {game.liveReleaseId && <Link className="secondary" to={`/?tab=new&game=${encodeURIComponent(game.id)}`}>Open in feed ↗</Link>}
      </div>
      <section className="studio-panel">
        <h2>Game card</h2>
        <label>Title<input value={game.title} onChange={(event) => setGame({ ...game, title: event.target.value })} /></label>
        <label>Description<textarea rows={7} value={game.description} onChange={(event) => setGame({ ...game, description: event.target.value })} /></label>
        <button className="primary" onClick={save}>{saved ? "Saved ✓" : "Save"}</button>
      </section>
    </div>
  );
}
