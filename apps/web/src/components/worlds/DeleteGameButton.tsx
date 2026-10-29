import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { Icon } from "../Icon";

export function DeleteGameButton({ gameId, title, onDeleted, disabled = false, compact = false }: {
  gameId: string; title: string; onDeleted: () => void; disabled?: boolean; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);
  const deleting = useRef(false);
  const headingId = useId();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (open) dialog.current?.showModal(); else dialog.current?.close(); }, [open]);
  async function remove() {
    if (deleting.current) return;
    deleting.current = true; setBusy(true); setError("");
    try {
      await api(`/api/studio/games/${encodeURIComponent(gameId)}`, { method: "DELETE", body: JSON.stringify({ confirm: true }) });
      if (mounted.current) { setOpen(false); onDeleted(); }
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof ApiError && cause.code === "not_found") { setOpen(false); onDeleted(); return; }
      setError(cause instanceof ApiError && cause.status === 401 ? "Sign in to the account that owns this creation, then try again." : "Couldn't confirm deletion. Refresh Workspace to check whether it is still there before trying again.");
    } finally { deleting.current = false; if (mounted.current) setBusy(false); }
  }
  return <>
    <button type="button" className={compact ? "world-icon-button workspace-delete-trigger" : "world-button workspace-delete-trigger"} aria-label={`Delete ${title}`} title="Delete creation" disabled={disabled || busy} onClick={() => { setError(""); setOpen(true); }}>
      <Icon name="trash" />{!compact && "Delete creation"}
    </button>
    <dialog className="world-dialog" ref={dialog} aria-labelledby={headingId} onCancel={event => { if (busy) event.preventDefault(); else setOpen(false); }}>
      <div className="world-dialog-heading"><h2 id={headingId}>Delete this creation forever?</h2><button type="button" className="world-icon-button" aria-label="Close delete dialog" disabled={busy} onClick={() => setOpen(false)}><Icon name="close" /></button></div>
      <p><strong>{title}</strong> will be permanently deleted, including its published version, draft, comments and uploaded files. This deletes the whole creation, not just the draft. This can't be undone.</p>
      <p>Its game server will be stopped and files will be cleaned up in the background.</p>
      {error && <p role="alert" className="workspace-error">{error}</p>}
      <div className="world-dialog-actions"><button type="button" className="world-button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="button" className="world-button workspace-delete-confirm" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Delete forever"}</button></div>
    </dialog>
  </>;
}
