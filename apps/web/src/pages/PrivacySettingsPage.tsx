import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../state/auth";
import { scopePermissions } from "../lib/access";
import "../styles/privacy.css";

type Connection = { id: string; name: string; scopes: string[]; lastUsedAt: string | null; revokedAt: string | null };
export function PrivacySettingsPage() {
  const { session, loading, showAuth } = useAuth();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cleared, setCleared] = useState(new URLSearchParams(window.location.search).has("cleared"));
  const [measurement, setMeasurement] = useState<boolean | null>(null);
  useEffect(() => { void api<{ enabled: boolean }>("/api/privacy/measurement").then(value => setMeasurement(value.enabled)).catch(() => undefined); }, []);
  useEffect(() => { document.title = "Privacy & connections · Flumen"; }, []);
  useEffect(() => {
    if (!session) return;
    let active = true;
    void api<Connection[]>("/api/studio/devices").then(rows => { if (active) { setConnections(rows); setReady(true); } }).catch(() => { if (active) setError("Could not load connections. Please try again."); });
    return () => { active = false; };
  }, [session]);
  async function revoke(id: string) {
    setBusy(true); setError("");
    try {
      await api(`/api/studio/devices/${encodeURIComponent(id)}`, { method: "DELETE" });
      setConnections(rows => rows.map(row => row.id === id ? { ...row, revokedAt: new Date().toISOString() } : row));
      setPending(null);
    } catch { setError("Could not revoke this connection. Please try again or contact support."); }
    finally { setBusy(false); }
  }
  async function clearBrowserData() {
    setBusy(true); setError("");
    try {
      await api("/api/privacy/clear-visitor", { method: "POST", body: "{}" });
      for (const storage of [localStorage, sessionStorage]) {
        const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key): key is string => Boolean(key && /^(flumen:|flumen-|flumen_)/.test(key)));
        for (const key of keys) storage.removeItem(key);
      }
      setCleared(true);
      window.location.assign("/settings/privacy?cleared=1");
    } catch { setError("Could not clear all browser data. You can clear site data in your browser settings."); }
    finally { setBusy(false); }
  }
  async function changeMeasurement() {
    setBusy(true); setError("");
    try { const result = await api<{ enabled: boolean }>("/api/privacy/measurement", { method: "POST", body: JSON.stringify({ enabled: !measurement }) }); setMeasurement(result.enabled); }
    catch { setError("Could not save your launch counting preference. Please try again."); }
    finally { setBusy(false); }
  }
  return <article className="information-page"><header><span className="information-eyebrow">YOUR FLUMEN</span><h1>Privacy & connections</h1><p>Choose who can publish for you and what this browser remembers.</p></header>
    {error && <p className="information-notice" role="alert">{error}</p>}
    <section><h2>Connected publishing tools</h2><p>Revoking a connection stops its future access. Worlds already uploaded or published remain in your account.</p>
      {loading ? <p role="status">Loading…</p> : !session ? <button className="world-button" onClick={() => showAuth()}>Sign in to manage connections</button> : !ready ? <p role="status">Loading connections…</p> : connections.filter(row => !row.revokedAt).length === 0 ? <p>No active publishing connections.</p> : <ul className="privacy-connections">{connections.filter(row => !row.revokedAt).map(row => <li key={row.id}><div><strong>{row.name}</strong><p>{scopePermissions(row.scopes.join(" ")).map(permission => permission.title).join(" · ")}</p>{row.lastUsedAt && <small>Last used {new Date(row.lastUsedAt).toLocaleDateString()}</small>}</div>{pending === row.id ? <div className="privacy-actions"><span>Revoke this tool’s access?</span><button className="world-button" disabled={busy} onClick={() => void revoke(row.id)}>Confirm revoke</button><button className="world-button" disabled={busy} onClick={() => setPending(null)}>Cancel</button></div> : <button className="world-button" onClick={() => setPending(row.id)}>Revoke access</button>}</li>)}</ul>}
    </section>
    <section><h2>Launch counting</h2><p>Flumen counts launches to help authors understand how often their worlds are opened. You can stop this browser from contributing launch records. This setting does not affect security logs or data handled by individual worlds.</p>{measurement !== null ? <><p>Launch counting is {measurement ? "on" : "off"} on this browser.</p><button className="world-button" disabled={busy} onClick={() => void changeMeasurement()}>{measurement ? "Turn off launch counting" : "Turn on launch counting"}</button></> : <p>Launch counting settings are unavailable. Please reload or contact support.</p>}</section>
    <section><h2>Data in this browser</h2><p>Clear your recently opened worlds, saved worlds, feed history and visitor cookie. This does not delete your account or published worlds. Individual worlds may keep data under their own origin.</p>{cleared && <p role="status">Flumen browsing data was cleared on this device.</p>}<button className="world-button" disabled={busy} onClick={() => void clearBrowserData()}>Clear Flumen browsing data</button></section>
    <section><h2>Delete your account or request a copy</h2><p>Email <a href="mailto:support@flumen.tech?subject=Flumen%20account%20data%20request">support@flumen.tech</a> from the address on your account. We verify ownership before deleting your profile, worlds, files and connections. Do not send your password, tokens or identity documents.</p><p>For one world, use Delete world in its Workspace page. <Link to="/privacy">Read the privacy policy</Link> for retention and backup details.</p></section>
  </article>;
}
