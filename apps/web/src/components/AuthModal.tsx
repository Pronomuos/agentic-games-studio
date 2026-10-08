import { useState } from "react";
import { authApi } from "../lib/api";
import { useAuth } from "../state/auth";
import { PRODUCT_WORDMARK } from "../lib/brand";

export function AuthModal() {
  const { modalOpen, hideAuth } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!modalOpen) return null;

  const google = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await authApi.google();
      if (result.url) window.location.assign(result.url);
      else setError("Google sign-in is unavailable");
    } catch {
      setError("Google sign-in is unavailable");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) hideAuth(); }}>
      <section className="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="modal-close" onClick={hideAuth} aria-label="Close">×</button>
        <div className="auth-brand">{PRODUCT_WORDMARK}</div>
        <h1 id="auth-title">Sign in</h1>
        <p>Play, comment, and publish your games.</p>
        <button className="google-button wide" disabled={busy} onClick={google}>
          <span>G</span> Continue with Google
        </button>
        {error && <div className="form-error">{error}</div>}
        {busy && <p className="auth-hint">Redirecting to Google…</p>}
      </section>
    </div>
  );
}
