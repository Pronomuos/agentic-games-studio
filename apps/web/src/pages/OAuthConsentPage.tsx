import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AccessCard, AccessPermissions } from "../components/AccessCard";
import { Icon } from "../components/Icon";
import { extractOAuthQuery, followOAuthRedirect, submitOAuthConsent } from "../lib/oauth-flow";
import { useAuth } from "../state/auth";
import { TermsNotice } from "../components/TermsNotice";
export function OAuthConsentPage() {
  const [params] = useSearchParams();
  const oauthQuery = extractOAuthQuery(params);
  const { session, profile, loading, showAuth } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (!loading && !session) showAuth(); }, [loading, session, showAuth]);
  const scope = new URLSearchParams(oauthQuery).get("scope") ?? "";
  async function respond(accept: boolean) {
    if (!session || !oauthQuery || busy) return;
    setBusy(true); setError("");
    try {
      const url = await submitOAuthConsent(oauthQuery, accept);
      if (url) followOAuthRedirect(url); else setError("Couldn't continue. Open the connection link again.");
    } catch { setError("Couldn't save your choice. Please try again."); }
    finally { setBusy(false); }
  }
  return <AccessCard><span className="access-tool-icon"><Icon name="cube" /></span><h1>Allow this connection?</h1><p>Connect the publishing tool that sent you here to your Flumen account.</p>
    {scope && <AccessPermissions scope={scope} />}
    {session && <div className="access-account"><span className="world-comment-avatar">{profile?.avatarUrl ? <img src={profile.avatarUrl} alt="" /> : session.user.name.slice(0, 1)}</span><span>Signed in as {profile?.handle ? `@${profile.handle}` : session.user.email}</span></div>}
    {!oauthQuery && <p className="access-error" role="alert">This connection link has expired or is incomplete. Start a new connection in your publishing tool.</p>}
    {error && <p className="access-error" role="alert">{error}</p>}
    {!session ? <button type="button" className="world-button primary-world access-wide" onClick={() => showAuth()}>Sign in to continue</button> : <div className="access-actions"><button type="button" className="world-button primary-world" disabled={busy || !oauthQuery} onClick={() => void respond(true)}>{busy ? "Saving…" : "Allow access"}</button><button type="button" className="world-button" disabled={busy || !oauthQuery} onClick={() => void respond(false)}>Cancel</button></div>}
    {session && oauthQuery && <TermsNotice connection />}
  </AccessCard>;
}
