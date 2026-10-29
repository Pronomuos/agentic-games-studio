import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../state/auth";
import { scopePermissions } from "../lib/access";
import "../styles/privacy.css";

type Connection = { id: string; name: string; scopes: string[]; lastUsedAt: string | null; revokedAt: string | null };
export function PrivacySettingsPage() {
  const { session, loading, showAuth, signOut } = useAuth();
  const [account, setAccount] = useState<{ accountId: string; worlds: number; canDelete: boolean } | null>(null);
  const [reviewDeletion, setReviewDeletion] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const deleted = new URLSearchParams(window.location.search).has("deleted");
  const [connections, setConnections] = useState<Connection[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cleared, setCleared] = useState(new URLSearchParams(window.location.search).has("cleared"));
  const [measurement, setMeasurement] = useState<boolean | null>(null);
  useEffect(() => { void api<{ enabled: boolean }>("/api/privacy/measurement").then(value => setMeasurement(value.enabled)).catch(() => undefined); }, []);
  useEffect(() => {
    setAccount(null); setReviewDeletion(false); setConfirmation("");
    if (!session) return;
    let active = true;
    void api<{ accountId: string; worlds: number; canDelete: boolean }>("/api/privacy/account").then(value => { if (active) setAccount(value); }).catch(() => { if (active) setError("Could not load account deletion settings. Please reload or contact support."); });
    return () => { active = false; };
  }, [session]);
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
    try { const result = await api<{ enabled: boolean }>("/api/privacy/measurement", { method: "POST", body: JSON.stringify({ enabled: !measurement }) }); setMeasurement(result.enabled); window.dispatchEvent(new Event("flumen:cookie-choice")); }
    catch { setError("Could not save your launch counting preference. Please try again."); }
    finally { setBusy(false); }
  }
  async function signInAgain() {
    setBusy(true); setError("");
    try { await signOut(); setReviewDeletion(false); setConfirmation(""); showAuth(); }
    catch { setError("Could not sign out. Please try again before deleting your account."); }
    finally { setBusy(false); }
  }
  async function deleteAccount() {
    if (busy || !account || confirmation !== "DELETE MY ACCOUNT") return;
    setBusy(true); setError("");
    try {
      const result = await api<{ deleted: boolean }>("/api/privacy/account", { method: "POST", body: JSON.stringify({ confirmation, accountId: account.accountId }) });
      if (!result.deleted) throw new Error("Deletion was not confirmed");
      for (const storage of [localStorage, sessionStorage]) {
        try {
          const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key): key is string => Boolean(key && /^(flumen:|flumen-|flumen_)/.test(key)));
          for (const key of keys) storage.removeItem(key);
        } catch { /* Account deletion already succeeded; browser restrictions must not hide it. */ }
      }
      window.location.assign("/settings/privacy?deleted=1");
    } catch (cause) {
      if (cause instanceof ApiError && (cause.code === "recent_sign_in_required" || cause.status === 401)) {
        setAccount(value => value ? { ...value, canDelete: false } : value);
        setReviewDeletion(false); setConfirmation("");
        setError("Sign in again before deleting your account.");
      } else if (cause instanceof ApiError && cause.code === "account_changed") {
        setReviewDeletion(false); setConfirmation(""); setAccount(null);
        setError("The signed-in account changed. Reload this page before continuing.");
      } else setError("Could not delete your account. Please try again or contact support.");
    } finally { setBusy(false); }
  }
  return <article className="information-page"><header><span className="information-eyebrow">YOUR FLUMEN</span><h1>Privacy & connections</h1><p>Choose who can publish for you and what this browser remembers.</p></header>
    {deleted && <p className="information-notice" role="status">Your Flumen account was deleted. File cleanup is scheduled; backup copies expire separately.</p>}
    {error && <p className="information-notice" role="alert">{error}</p>}
    <section><h2>Connected publishing tools</h2><p>Revoking a connection stops its future access. Creations already uploaded or published remain in your account.</p>
      {loading ? <p role="status">Loading…</p> : !session ? <button className="world-button" onClick={() => showAuth()}>Sign in to manage connections</button> : !ready ? <p role="status">Loading connections…</p> : connections.filter(row => !row.revokedAt).length === 0 ? <p>No active publishing connections.</p> : <ul className="privacy-connections">{connections.filter(row => !row.revokedAt).map(row => <li key={row.id}><div><strong>{row.name}</strong><p>{scopePermissions(row.scopes.join(" ")).map(permission => permission.title).join(" · ")}</p>{row.lastUsedAt && <small>Last used {new Date(row.lastUsedAt).toLocaleDateString()}</small>}</div>{pending === row.id ? <div className="privacy-actions"><span>Revoke this tool’s access?</span><button className="world-button" disabled={busy} onClick={() => void revoke(row.id)}>Confirm revoke</button><button className="world-button" disabled={busy} onClick={() => setPending(null)}>Cancel</button></div> : <button className="world-button" onClick={() => setPending(row.id)}>Revoke access</button>}</li>)}</ul>}
    </section>
    <section><h2>Launch counting</h2><p>Flumen counts launches to help authors understand how often their creations are opened. Optional counting is off until you allow it. You can change your choice at any time. This setting does not affect security logs or data handled by individual creations.</p>{measurement !== null ? <><p>Launch counting is {measurement ? "on" : "off"} on this browser.</p><button className="world-button" disabled={busy} onClick={() => void changeMeasurement()}>{measurement ? "Turn off launch counting" : "Turn on launch counting"}</button></> : <p>Launch counting settings are unavailable. Please reload or contact support.</p>}</section>
    <section><h2>Data in this browser</h2><p>Clear your recently opened creations, saved creations, feed history and visitor cookie. This does not delete your account or published creations. Individual creations may keep data under their own origin.</p>{cleared && <p role="status">Flumen browsing data was cleared on this device.</p>}<button className="world-button" disabled={busy} onClick={() => void clearBrowserData()}>Clear Flumen browsing data</button></section>
    <section className="account-deletion"><h2>Delete your account</h2><p>Permanently remove your profile, creations, comments and connected publishing access. Published creations stop being available; files are removed through scheduled cleanup. Backup copies expire separately. This cannot be undone.</p>
      {loading ? <p role="status">Loading…</p> : !session ? <button className="world-button" onClick={() => showAuth()}>Sign in to manage your account</button> : !account ? <p>Account deletion settings are unavailable. Please reload or contact support.</p> : !account.canDelete ? <><p>For your security, sign in again before deleting your account.</p><button className="world-button" disabled={busy} onClick={() => void signInAgain()}>Sign in again</button></> : !reviewDeletion ? <button className="world-button" disabled={busy} onClick={() => setReviewDeletion(true)}>Review account deletion</button> : <form className="account-deletion-form" onSubmit={event => { event.preventDefault(); void deleteAccount(); }}>
        <p>You are deleting {account.worlds} {account.worlds === 1 ? "creation" : "creations"} and the account signed in as <strong>{session.user.email}</strong>. Keep any source files you need before continuing.</p><label htmlFor="delete-account-confirmation">Type DELETE MY ACCOUNT to confirm</label><input id="delete-account-confirmation" autoComplete="off" spellCheck={false} value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} /><div className="privacy-actions"><button type="submit" className="world-button danger-button" disabled={busy || confirmation !== "DELETE MY ACCOUNT"}>{busy ? "Deleting…" : "Permanently delete account"}</button><button type="button" className="world-button" disabled={busy} onClick={() => { setReviewDeletion(false); setConfirmation(""); }}>Cancel</button></div>
      </form>}
      <p><Link to="/privacy">Read the privacy policy</Link> for retention and backup details. For one creation, use Delete creation in Workspace.</p>
    </section>
    <section><h2>Request a copy or get help</h2><p>Email <a href="mailto:support@flumen.tech?subject=Flumen%20account%20data%20request">support@flumen.tech</a> from the address on your account for a copy, correction or help if you cannot sign in. We verify ownership before acting. Do not send passwords, tokens or identity documents.</p></section>
  </article>;
}
