import { useEffect, useRef, useState } from "react";
import { authApi, ApiError } from "../lib/api";
import { useAuth } from "../state/auth";
import { Icon } from "./Icon";
import { LegalLinks } from "./LegalLinks";
import { TermsNotice } from "./TermsNotice";

function GoogleMark() {
  return <svg viewBox="0 0 48 48" width="21" height="21" aria-hidden="true"><path fill="#4285F4" d="M44.5 24.5c0-1.5-.1-3-.4-4.5H24v8.5h11.5a9.8 9.8 0 0 1-4.3 6.4v5.3h7c4.1-3.8 6.3-9.3 6.3-15.7Z"/><path fill="#34A853" d="M24 45c5.8 0 10.7-1.9 14.2-5.2l-7-5.3c-1.9 1.3-4.3 2-7.2 2-5.6 0-10.4-3.8-12.1-8.9H4.7v5.5A21.4 21.4 0 0 0 24 45Z"/><path fill="#FBBC05" d="M11.9 27.6a12.8 12.8 0 0 1 0-8.2v-5.5H4.7a21 21 0 0 0 0 19.2Z"/><path fill="#EA4335" d="M24 10.5c3.2 0 6.1 1.1 8.4 3.3l6.3-6.2A21 21 0 0 0 4.7 13.9l7.2 5.5C13.6 14.3 18.4 10.5 24 10.5Z"/></svg>;
}
export function AuthModal() {
  const { modalOpen, hideAuth, completeAuth } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [notice, setNotice] = useState("");
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const operation = useRef(0);
  function authError(cause: unknown) {
    if (cause instanceof ApiError) {
      if (cause.status === 429 || cause.code === "OTP_RATE_LIMITED") return "Too many requests. Wait a minute before trying again.";
      if (cause.code === "INVALID_EMAIL") return "Enter a valid email address.";
      if (cause.code === "OTP_EXPIRED") return "This code expired. Request a new code.";
      if (cause.code === "TOO_MANY_ATTEMPTS") return "Too many incorrect attempts. Request a new code.";
      if (cause.code === "INVALID_OTP") return "That code is incorrect or has already been used. Check the latest email or request a new code.";
      if (cause.code === "EMAIL_DELIVERY_FAILED") return "We couldn't send your code. Please try again in a minute or continue with Google.";
    }
    return "Couldn't complete sign-in. Please try again.";
  }
  useEffect(() => {
    if (!sentTo) return;
    const update = () => setSecondsLeft(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update(); const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt, sentTo]);
  useEffect(() => { if (modalOpen) { if (sentTo) codeInput.current?.focus(); else emailInput.current?.focus(); } }, [modalOpen, sentTo]);
  useEffect(() => {
    if (!modalOpen) return;
    operation.current++;
    setError(""); setBusy(false); setEmail(""); setSentTo(""); setCode(""); setNotice("");
    const element = dialog.current; element?.showModal();
    return () => { operation.current++; element?.close(); };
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
  async function requestCode(resend = false) {
    if (busy || (resend && secondsLeft > 0)) return;
    const destination = resend ? sentTo : email.trim().toLowerCase();
    const current = ++operation.current;
    setBusy(true); setError(""); setNotice("");
    try {
      await authApi.requestSignInCode(destination);
      if (current !== operation.current) return;
      setSentTo(destination); setCode(""); setResendAt(Date.now() + 60_000); setSecondsLeft(60);
      setNotice(resend ? "A new code was sent. Use the latest email." : "Code sent. Check your inbox and spam folder.");
      if (resend) codeInput.current?.focus();
    } catch (cause) { if (current === operation.current) setError(authError(cause)); }
    finally { if (current === operation.current) setBusy(false); }
  }
  async function verifyCode() {
    if (busy || !/^\d{6}$/.test(code)) return;
    const current = ++operation.current;
    setBusy(true); setError("");
    try {
      await authApi.signInCode(sentTo, code);
      if (current === operation.current) await completeAuth();
    } catch (cause) { if (current === operation.current) setError(authError(cause)); }
    finally { if (current === operation.current) setBusy(false); }
  }
  if (!modalOpen) return null;
  return <dialog ref={dialog} className="access-dialog" aria-label="Sign in" onCancel={event => { if (busy) event.preventDefault(); else hideAuth(); }} onClick={(event) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!busy && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) hideAuth();
  }}>
    <div className="access-dialog-top"><span className="access-wordmark">flumen</span><button type="button" className="world-icon-button" disabled={busy} onClick={hideAuth} aria-label="Close sign in"><Icon name="close" /></button></div>
    <h1>Sign in to Flumen</h1>
    <p>Sign in to save worlds, comment and publish.</p>
    {sentTo ? <form className="access-email-form" onSubmit={event => { event.preventDefault(); void verifyCode(); }}>
      <p className="access-email-destination">Enter the six-digit code sent to <strong>{sentTo}</strong>.</p>
      <label htmlFor="flumen-signin-code">Verification code</label>
      <input ref={codeInput} id="flumen-signin-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} disabled={busy} required aria-describedby="flumen-code-help" />
      <small id="flumen-code-help">The code expires in 10 minutes. Only the latest code works.</small>
      <button className="world-button primary-world access-wide" type="submit" disabled={busy || code.length !== 6}>{busy ? "Signing in…" : "Verify and sign in"}</button>
      <div className="access-email-actions"><button type="button" disabled={busy || secondsLeft > 0} onClick={() => void requestCode(true)}>{secondsLeft > 0 ? `Resend in ${secondsLeft}s` : "Resend code"}</button><button type="button" disabled={busy} onClick={() => { setSentTo(""); setCode(""); setError(""); setNotice(""); }}>Use another email</button></div>
    </form> : <form className="access-email-form" onSubmit={event => { event.preventDefault(); void requestCode(); }}>
      <label htmlFor="flumen-signin-email">Email</label><input ref={emailInput} id="flumen-signin-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} required placeholder="you@example.com" />
      <button className="world-button primary-world access-wide" type="submit" disabled={busy || !email.trim()}>{busy ? "Sending code…" : "Continue with email"}</button>
    </form>}
    {notice && <p className="access-email-notice" role="status">{notice}</p>}
    {error && <p className="access-error" role="alert">{error}</p>}
    <div className="access-divider"><span>or</span></div>
    <button type="button" className="access-google" disabled={busy} onClick={() => void google()}><GoogleMark />Continue with Google</button>
    <TermsNotice onNavigate={hideAuth} />
    <div className="access-little-world" aria-hidden="true"><Icon name="cube" /><Icon name="leaf" /></div>
    <small>Explore, publish and share interactive worlds.</small>
    <div onClick={hideAuth}><LegalLinks /></div>
  </dialog>;
}
