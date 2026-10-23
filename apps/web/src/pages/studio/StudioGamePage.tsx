import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ServerPanel } from "./ServerPanel";
import { api } from "../../lib/api";

type StudioGame = {
  id: string;
  title: string;
  description: string;
  artifactUrl: string | null;
};

export function StudioGamePage() {
  const { gameId = "" } = useParams();
  const navigate = useNavigate();
  const [game, setGame] = useState<StudioGame | null>(null);
  const [draft, setDraft] = useState({ title: "", description: "" });
  const [saved, setSaved] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    void api<StudioGame>(`/api/studio/games/${gameId}`).then((row) => {
      setGame(row);
      setDraft({ title: row.title, description: row.description });
    });
  }, [gameId]);

  useEffect(() => {
    if (!deleteOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) setDeleteOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteOpen, deleting]);

  if (!game) return <div className="page"><div className="empty-state">Loading game…</div></div>;

  const save = async () => {
    const updated = await api<Partial<StudioGame>>(`/api/studio/games/${gameId}`, {
      method: "PATCH",
      body: JSON.stringify({ title: draft.title, description: draft.description }),
    });
    setGame({ ...game, ...updated });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  const openDelete = () => {
    setDeleteError("");
    setDeleteOpen(true);
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteOpen(false);
    setDeleteError("");
  };

  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api(`/api/studio/games/${gameId}`, { method: "DELETE" });
      navigate("/studio", { replace: true });
    } catch {
      setDeleting(false);
      setDeleteError("Could not delete this game. Try again.");
    }
  };

  return (
    <div className="page studio-page">
      <Link className="back-link" to="/studio">← All games</Link>
      <div className="studio-heading">
        <div><span className="eyebrow">GAME DETAILS</span><h1>{game.title}</h1></div>
        {game.artifactUrl && <Link className="secondary" to={`/play?tab=new&game=${encodeURIComponent(game.id)}`}>Open in feed ↗</Link>}
      </div>
      <section className="studio-panel">
        <h2>Game card</h2>
        <label>Title<input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>Description<textarea rows={7} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
        <button className="primary" type="button" onClick={save} disabled={deleting}>{saved ? "Saved ✓" : "Save"}</button>
      </section>

      <ServerPanel gameId={gameId} />

      <section className="studio-danger-zone" aria-labelledby="studio-delete-heading">
        <h2 id="studio-delete-heading">Delete game</h2>
        <p>Permanently remove this game from Flumen. It will disappear from your studio and the public feed.</p>
        <button className="secondary studio-danger-trigger" type="button" onClick={openDelete} disabled={deleting}>
          Delete forever
        </button>
      </section>

      {deleteOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => { if (event.target === event.currentTarget) closeDelete(); }}
        >
          <section className="studio-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="studio-delete-dialog-title">
            <button className="modal-close" type="button" onClick={closeDelete} disabled={deleting} aria-label="Close">×</button>
            <h1 id="studio-delete-dialog-title">Delete forever?</h1>
            <p>
              <strong>{game.title}</strong> will be deleted forever and you won&apos;t be able to get it back.
            </p>
            {deleteError && <p className="form-error">{deleteError}</p>}
            <div className="studio-delete-dialog-actions">
              <button className="secondary" type="button" onClick={closeDelete} disabled={deleting}>Cancel</button>
              <button className="studio-delete-confirm" type="button" onClick={() => void remove()} disabled={deleting}>
                {deleting ? "Deleting…" : "Delete forever"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
