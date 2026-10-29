import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { DeviceLookupError, loadDeviceStatus, type DeviceStatus } from "../lib/device-approval";
import { useAuth } from "../state/auth";
import { AccessCard, AccessPermissions } from "../components/AccessCard";
import { Icon } from "../components/Icon";
import { TermsNotice } from "../components/TermsNotice";

function deviceError(cause: unknown) {
  if (cause instanceof DeviceLookupError) return cause.message;
  if (cause instanceof ApiError && cause.status === 429) return "Too many attempts. Wait a moment, then start the connection again.";
  if (cause instanceof ApiError && (cause.status === 404 || /expired|invalid|not_found/.test(cause.code))) return "This code is invalid or expired. Start the connection again in your AI assistant or terminal.";
  return "Couldn't reach the connection. Please try again.";
}
export function DeviceApprovalPage() {
  const [params] = useSearchParams();
  const code = params.get("user_code") ?? params.get("userCode") ?? "";
  const { session, profile, loading: authLoading, showAuth } = useAuth();
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [outcome, setOutcome] = useState<"approved" | "denied" | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setStatus(null); setError(""); setOutcome(null);
    if (!code || !session || authLoading) { setLoading(false); return; }
    setLoading(true);
    const lookup = import.meta.env.VITE_USE_MOCK_DATA === "true" ? api<DeviceStatus>(`/api/auth/device?user_code=${encodeURIComponent(code)}`) : loadDeviceStatus(session.user.id, code);
    lookup.then((value) => { if (active) setStatus(value); }).catch((cause) => { if (active) setError(deviceError(cause)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [code, session?.user.id, authLoading, retry]);
  const clientName = status?.client_name?.trim() || "Flumen Publish";
  async function respond(accept: boolean) {
    if (busy || status?.status !== "pending") return;
    setBusy(true); setError("");
    try { await api(accept ? "/api/auth/device/approve" : "/api/auth/device/deny", { method: "POST", body: JSON.stringify({ userCode: code }) }); setOutcome(accept ? "approved" : "denied"); }
    catch (cause) { setError(deviceError(cause)); }
    finally { setBusy(false); }
  }
  const avatar = profile?.avatarUrl ?? session?.user.image;
  return <AccessCard>
    <span className="access-tool-icon"><Icon name={outcome === "approved" ? "check" : "cube"} /></span>
    {authLoading || loading ? <><h1>Connecting</h1><p role="status">Loading connection details…</p></> : outcome ? <><h1>{outcome === "approved" ? `${clientName} is connected` : "Request cancelled"}</h1><p>{outcome === "approved" ? "You can return to your AI assistant or terminal to continue." : "No access was granted. You can close this tab."}</p><Link className="world-button" to="/workspace">Back to Workspace</Link></> : !session ? <><h1>Sign in to connect</h1><p>Connect the tool you're using to publish your creations.</p><button type="button" className="world-button primary-world access-wide" onClick={() => showAuth()}>Sign in to Flumen</button></> : !code ? <><h1>This link needs a code.</h1><p>Start the connection from your AI assistant or terminal, then open the link it gives you.</p><Link className="world-button" to="/workspace">Back to Workspace</Link></> : status?.status === "pending" ? <>
      <h1>Connect {clientName}?</h1><p>Let your publishing tool work on your creations for you.</p>
      <div className="access-code" aria-label="Confirmation code">{code}</div><small>Check this code matches your AI assistant or terminal.</small>
      <AccessPermissions scope={status.scope ?? ""} />
      <div className="access-account"><span className="world-comment-avatar">{avatar ? <img src={avatar} alt="" /> : session.user.name.slice(0, 1)}</span><span>Signed in as {profile?.handle ? `@${profile.handle}` : session.user.email}</span></div>
      {error && <p className="access-error" role="alert">{error}</p>}
      <div className="access-actions"><button type="button" className="world-button primary-world" disabled={busy} onClick={() => void respond(true)}>{busy ? "Saving…" : "Allow access"}</button><button type="button" className="world-button" disabled={busy} onClick={() => void respond(false)}>Cancel</button></div>
      <TermsNotice connection />
    </> : <><h1>{error ? "Couldn't connect" : "This request is no longer pending."}</h1><p className={error ? "access-error" : ""} role={error ? "alert" : undefined}>{error || "Start a new connection in your AI assistant or terminal."}</p><button type="button" className="world-button" onClick={() => setRetry(retry + 1)}>Try again</button></>}
  </AccessCard>;
}
