import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PRODUCT_NAME } from "../lib/brand";
import { extractOAuthQuery, followOAuthRedirect, submitOAuthConsent } from "../lib/oauth-flow";
import { useAuth } from "../state/auth";

export function OAuthConsentPage() {
  const [params] = useSearchParams();
  const oauthQuery = extractOAuthQuery(params);
  const { session, showAuth } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!session) showAuth();
  }, [session, showAuth]);

  const respond = async (accept: boolean) => {
    if (!session || !oauthQuery) return;
    setBusy(true);
    setError("");
    try {
      followOAuthRedirect(await submitOAuthConsent(oauthQuery, accept));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page connect-page">
      <section className="connect-card">
        <span className="eyebrow">OAUTH CONSENT</span>
        <h1>Allow this app?</h1>
        <p>A Games Upload client (CLI or tool) is requesting access to your {PRODUCT_NAME} account (publish games, read drafts).</p>
        {error && <p className="error-text">{error}</p>}
        {!oauthQuery && <p className="error-text">Authorization link expired or invalid. Run <code>flumen-publish login</code> again.</p>}
        {!session ? (
          <button className="primary wide" onClick={() => showAuth()}>Sign in to continue</button>
        ) : (
          <div className="scope-list">
            <button className="primary wide" disabled={busy || !oauthQuery} onClick={() => void respond(true)}>Allow</button>
            <button className="secondary wide" disabled={busy || !oauthQuery} onClick={() => void respond(false)}>Deny</button>
          </div>
        )}
      </section>
    </div>
  );
}
