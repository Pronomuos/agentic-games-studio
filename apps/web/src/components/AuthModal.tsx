import { useEffect, useRef, useState } from "react";
import { authApi } from "../lib/api";
import { useAuth } from "../state/auth";
import { Icon } from "./Icon";
import { LegalLinks } from "./LegalLinks";
import { TermsNotice } from "./TermsNotice";

function GoogleMark() {
  return <svg viewBox="0 0 48 48" width="21" height="21" aria-hidden="true"><path fill="#4285F4" d="M44.5 24.5c0-1.5-.1-3-.4-4.5H24v8.5h11.5a9.8 9.8 0 0 1-4.3 6.4v5.3h7c4.1-3.8 6.3-9.3 6.3-15.7Z"/><path fill="#34A853" d="M24 45c5.8 0 10.7-1.9 14.2-5.2l-7-5.3c-1.9 1.3-4.3 2-7.2 2-5.6 0-10.4-3.8-12.1-8.9H4.7v5.5A21.4 21.4 0 0 0 24 45Z"/><path fill="#FBBC05" d="M11.9 27.6a12.8 12.8 0 0 1 0-8.2v-5.5H4.7a21 21 0 0 0 0 19.2Z"/><path fill="#EA4335" d="M24 10.5c3.2 0 6.1 1.1 8.4 3.3l6.3-6.2A21 21 0 0 0 4.7 13.9l7.2 5.5C13.6 14.3 18.4 10.5 24 10.5Z"/></svg>;
}
export function AuthModal() {
  const { modalOpen, hideAuth } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!modalOpen) return;
    setError(""); setBusy(false);
    const element = dialog.current; element?.showModal();
    return () => element?.close();
  }, [modalOpen]);
  async function google() {
    setBusy(true); setError("");
    try {
      const result = await authApi.google();
      if (result.url) window.location.assign(result.url);
      else setError("Google sign-in is unavailable. Please try again.");
    } catch { setError("Google sign-in is unavailable. Please try again."); }
    finally { setBusy(false); }
  }
  if (!modalOpen) return null;
  return <dialog ref={dialog} className="access-dialog" aria-label="Sign in" onCancel={hideAuth} onClick={(event) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) hideAuth();
  }}>
    <div className="access-dialog-top"><span className="access-wordmark">flumen</span><button type="button" className="world-icon-button" onClick={hideAuth} aria-label="Close sign in"><Icon name="close" /></button></div>
    <h1>Sign in to Flumen</h1>
    <p>Sign in to save worlds, comment and publish.</p>
    <button type="button" className="access-google" disabled={busy} onClick={() => void google()}><GoogleMark />{busy ? "Connecting…" : "Continue with Google"}</button>
    <TermsNotice onNavigate={hideAuth} />
    {error && <p className="access-error" role="alert">{error}</p>}
    <div className="access-little-world" aria-hidden="true"><Icon name="cube" /><Icon name="leaf" /></div>
    <small>Explore, publish and share interactive worlds.</small>
    <div onClick={hideAuth}><LegalLinks /></div>
  </dialog>;
}
