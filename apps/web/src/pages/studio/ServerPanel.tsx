import { useEffect, useState } from "react";
import { api, ApiError } from "../../lib/api";

type ServerStatus = { enabled: boolean; available: boolean; state: string; mode: string; error: string | null; logs: string; metrics: { cpuPercent?: number; memoryMiB?: number; connections?: number }; secretNames: string[]; canRollback: boolean };
const stateNames: Record<string, string> = { stopped: "Sleeping", starting: "Starting", running: "Running", stopping: "Stopping", failed: "Needs attention" };
const errorNames: Record<string, string> = { capacity_unavailable: "All server slots are currently in use. Try again later.", runtime_disabled: "Server hosting has not been enabled yet.", publication_in_progress: "Wait for publication to finish before changing the server.", server_start_failed: "The server could not start. Check its logs.", server_health_timeout: "The server did not become ready in time.", secret_limit_exceeded: "The game has reached its secret storage limit." };
export function ServerPanel({ gameId }: { gameId: string }) {
  const [server, setServer] = useState<ServerStatus | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [name, setName] = useState(""); const [value, setValue] = useState("");
  const load = () => api<ServerStatus>(`/api/studio/games/${gameId}/server`).then(setServer);
  useEffect(() => {
    let alive = true;
    const refresh = () => api<ServerStatus>(`/api/studio/games/${gameId}/server`).then(data => { if (alive) setServer(data); }).catch(() => undefined);
    void refresh(); const timer = setInterval(() => void refresh(), 5000);
    return () => { alive = false; clearInterval(timer); };
  }, [gameId]);
  async function perform(action: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await action(); await load(); }
    catch (cause) { const code = cause instanceof ApiError ? cause.code : "server_action_failed"; setError(errorNames[code] ?? "Could not complete the server action. Try again."); }
    finally { setBusy(false); }
  }
  if (!server) return null;
  return <section className="studio-panel" aria-labelledby="game-server-heading">
    <h2 id="game-server-heading">Game server</h2>
    {!server.available && <p>Server hosting has not been enabled yet.</p>}
    <p>{server.enabled ? server.mode === "stopped" ? "Stopped by you" : stateNames[server.state] ?? server.state : "This game has no server. Publish a project with studio.json to add one."}</p>
    {server.enabled && <>
      <p>The server starts when players arrive and sleeps after 15 minutes without activity. Updating or restarting ends current matches.</p>
      <p>{server.metrics.connections ?? 0} connections · {Math.round(server.metrics.memoryMiB ?? 0)} MB memory · {(server.metrics.cpuPercent ?? 0).toFixed(1)}% CPU</p>
      <div className="studio-server-actions">
        {["start", "stop", "restart"].map(action => <button className="secondary" key={action} disabled={busy || !server.available} onClick={() => void perform(() => api(`/api/studio/games/${gameId}/server/${action}`, { method: "POST", body: "{}" }))}>{action[0].toUpperCase() + action.slice(1)}</button>)}
      </div>
      {server.error && <p className="form-error">{errorNames[server.error] ?? "The server needs attention. Check its logs, then restart it."}</p>}
      <details><summary>Server logs</summary><pre className="studio-server-logs">{server.logs || "No logs yet."}</pre></details>
    </>}
    {server.canRollback && <button className="secondary" disabled={busy || !server.available} onClick={() => void perform(() => api(`/api/studio/games/${gameId}/server/rollback`, { method: "POST", body: "{}" }))}>Restore previous version</button>}
    {server.available && <>
      <h3>Server secrets</h3><p>Saved values are hidden. Changes apply on the next start or restart.</p>
      {server.secretNames.map(secret => <div className="studio-server-secret" key={secret}><code>{secret}</code><button className="secondary" disabled={busy} onClick={() => void perform(() => api(`/api/studio/games/${gameId}/server/secrets/${encodeURIComponent(secret)}`, { method: "DELETE" }))}>Remove</button></div>)}
      <form onSubmit={event => { event.preventDefault(); void perform(async () => { await api(`/api/studio/games/${gameId}/server/secrets/${encodeURIComponent(name)}`, { method: "PUT", body: JSON.stringify({ value }) }); setName(""); setValue(""); }); }}>
        <label>Name<input value={name} onChange={event => setName(event.target.value.toUpperCase())} pattern="[A-Z][A-Z0-9_]{0,63}" placeholder="DATABASE_URL" required autoComplete="off" /></label>
        <label>Value<input type="password" value={value} onChange={event => setValue(event.target.value)} required autoComplete="new-password" /></label>
        <button className="secondary" disabled={busy} type="submit">Save secret</button>
      </form>
    </>}
    {busy && <p role="status">Applying changes…</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>;
}
