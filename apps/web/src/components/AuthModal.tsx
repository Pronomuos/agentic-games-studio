import { useEffect, useRef, useState } from "react";
import { authApi, ApiError } from "../lib/api";
import { useAuth } from "../state/auth";
import { Icon } from "./Icon";
import { LegalLinks } from "./LegalLinks";
import { TermsNotice } from "./TermsNotice";

function GoogleMark() {
  return <svg viewBox="0 0 48 48" width="21" height="21" aria-hidden="true"><path fill="#4285F4" d="M44.5 24.5c0-1.5-.1-3-.4-4.5H24v8.5h11.5a9.8 9.8 0 0 1-4.3 6.4v5.3h7c4.1-3.8 6.3-9.3 6.3-15.7Z"/><path fill="#34A853" d="M24 45c5.8 0 10.7-1.9 14.2-5.2l-7-5.3c-1.9 1.3-4.3 2-7.2 2-5.6 0-10.4-3.8-12.1-8.9H4.7v5.5A21.4 21.4 0 0 0 24 45Z"/><path fill="#FBBC05" d="M11.9 27.6a12.8 12.8 0 0 1 0-8.2v-5.5H4.7a21 21 0 0 0 0 19.2Z"/><path fill="#EA4335" d="M24 10.5c3.2 0 6.1 1.1 8.4 3.3l6.3-6.2A21 21 0 0 0 4.7 13.9l7.2 5.5C13.6 14.3 18.4 10.5 24 10.5Z"/></svg>;
}
type Mode = "password" | "signup" | "code" | "verify" | "reset" | "reset-code";
type CodePurpose = "sign-in" | "email-verification" | "forget-password";

export function AuthModal() {
  const { modalOpen, hideAuth, completeAuth } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const operation = useRef(0);
  const [mode, setMode] = useState<Mode>("password");
  const [purpose, setPurpose] = useState<CodePurpose>("sign-in");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [codeFocused, setCodeFocused] = useState(false);
  const [codeCaret, setCodeCaret] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const enteringCode = mode === "verify" || mode === "reset-code";
  const creatingPassword = mode === "signup" || mode === "reset-code";
  const title = mode === "signup" ? "Create your account" : mode === "reset" ? "Set or reset your password" : mode === "reset-code" ? "Choose a new password" : mode === "verify" ? "Check your email" : mode === "code" ? "Sign in with a code" : "Welcome back";
  const description = mode === "reset" ? "Get a code by email to set a password for your existing account." : mode === "signup" ? "Create an account, then verify your email with a code." : mode === "verify" ? "We sent a 6-digit code to" : mode === "reset-code" ? "Verify your email and choose a new password." : mode === "code" ? "We'll email you a code. No password needed." : "Sign in to create, save and share worlds.";

  function authError(cause: unknown) {
    if (cause instanceof ApiError) {
      if (cause.status === 429 || cause.code === "OTP_RATE_LIMITED") return "Too many requests. Wait a minute before trying again.";
      if (cause.code === "INVALID_EMAIL") return "Enter a valid email address.";
      if (["INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD"].includes(cause.code)) return "Email or password is incorrect. You can also sign in with a code.";
      if (cause.code === "PASSWORD_TOO_SHORT") return "Use at least 12 characters for your password.";
      if (cause.code === "PASSWORD_TOO_LONG") return "Use no more than 128 characters for your password.";
      if (cause.code.startsWith("USER_ALREADY_EXISTS")) return "An account already exists. Sign in or set/reset your password.";
      if (cause.code === "OTP_EXPIRED") return "This code expired. Request a new code.";
      if (cause.code === "TOO_MANY_ATTEMPTS") return "Too many incorrect attempts. Request a new code.";
      if (cause.code === "INVALID_OTP") return "That code is incorrect or has already been used. Check the latest email or request a new code.";
      if (cause.code === "USER_NOT_FOUND") return "No account could be verified. Create an account or sign in with a code.";
      if (cause.code === "EMAIL_DELIVERY_FAILED") return "We couldn't send your code. Please try again in a minute or continue with Google.";
    }
    return "Couldn't complete sign-in. Please try again.";
  }
  function switchMode(next: Mode) {
    operation.current++;
    setShowPassword(false);
    setMode(next); setError(""); setNotice(""); setPassword(""); setConfirmation(""); setCode(""); setSentTo("");
  }
  function codeSent(destination: string, type: CodePurpose, resent = false) {
    setPurpose(type); setSentTo(destination); setEmail(destination); setCode(""); setConfirmation("");
    setCodeCaret(0); setShowPassword(false);
    if (type !== "email-verification") setPassword("");
    setMode(type === "forget-password" ? "reset-code" : "verify");
    setResendAt(Date.now() + 60_000); setSecondsLeft(60);
    setNotice(type === "forget-password" ? "If an account exists for this email, we sent a code. Check your inbox and spam folder." : type === "email-verification" && !resent ? "Check your email for a verification code. Already registered? Go back to sign in or set/reset your password." : resent ? "A new code was sent. Use the latest email." : "Code sent. Check your inbox and spam folder.");
  }
  async function sendCode(destination: string, type: CodePurpose) {
    if (type === "sign-in") await authApi.requestSignInCode(destination);
    else if (type === "forget-password") await authApi.requestPasswordReset(destination);
    else await authApi.sendOtp(destination, "email-verification");
  }
  useEffect(() => {
    if (!sentTo) return;
    const update = () => setSecondsLeft(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update(); const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt, sentTo]);
  useEffect(() => {
    if (modalOpen) { if (enteringCode) codeInput.current?.focus(); else emailInput.current?.focus(); }
  }, [modalOpen, mode, enteringCode]);
  useEffect(() => {
    if (!modalOpen) { setPassword(""); setConfirmation(""); setCode(""); setShowPassword(false); return; }
    operation.current++;
    setMode("password"); setError(""); setBusy(false); setEmail(""); setPassword(""); setConfirmation(""); setSentTo(""); setCode(""); setNotice("");
    const element = dialog.current; element?.showModal();
    return () => { operation.current++; element?.close(); };
  }, [modalOpen]);
  async function google() {
    const current = ++operation.current;
    setBusy(true); setError("");
    try {
      const result = await authApi.google();
      if (current !== operation.current) return;
      if (result.url) window.location.assign(result.url);
      else setError("Google sign-in is unavailable. Please try again.");
    } catch { if (current === operation.current) setError("Google sign-in is unavailable. Please try again."); }
    finally { if (current === operation.current) setBusy(false); }
  }
  async function resendCode() {
    if (busy || secondsLeft > 0) return;
    const current = ++operation.current;
    setBusy(true); setError(""); setNotice("");
    try {
      await sendCode(sentTo, purpose);
      if (current === operation.current) codeSent(sentTo, purpose, true);
    } catch (cause) { if (current === operation.current) setError(authError(cause)); }
    finally { if (current === operation.current) setBusy(false); }
  }
  async function submit() {
    if (busy) return;
    if (creatingPassword && password !== confirmation) { setError("Passwords don't match."); return; }
    const current = ++operation.current;
    const destination = email.trim().toLowerCase();
    setBusy(true); setError(""); setNotice("");
    try {
      if (mode === "password") {
        try { await authApi.signIn(destination, password); }
        catch (cause) {
          if (!(cause instanceof ApiError) || cause.code !== "EMAIL_NOT_VERIFIED") throw cause;
          await sendCode(destination, "email-verification");
          if (current === operation.current) codeSent(destination, "email-verification");
          return;
        }
        if (current === operation.current) await completeAuth();
      } else if (mode === "signup") {
        await authApi.signUp(destination.split("@")[0].slice(0, 100), destination, password);
        if (current === operation.current) codeSent(destination, "email-verification");
      } else if (mode === "code" || mode === "reset") {
        const type = mode === "code" ? "sign-in" : "forget-password";
        await sendCode(destination, type);
        if (current === operation.current) codeSent(destination, type);
      } else if (mode === "reset-code") {
        await authApi.resetPassword(sentTo, code, password);
        if (current === operation.current) {
          switchMode("password");
          setNotice("Password saved. Sign in with your new password.");
          setBusy(false);
        }
      } else {
        if (purpose === "email-verification") await authApi.verifyEmail(sentTo, code, password);
        else await authApi.signInCode(sentTo, code);
        if (current === operation.current) await completeAuth();
      }
    } catch (cause) { if (current === operation.current) setError(authError(cause)); }
    finally { if (current === operation.current) setBusy(false); }
  }
  if (!modalOpen) return null;
  return <dialog ref={dialog} className="access-dialog" aria-label="Sign in" onCancel={event => { if (busy) event.preventDefault(); else hideAuth(); }} onClick={event => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!busy && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) hideAuth();
  }}>
    <div className="access-dialog-top"><span className="access-wordmark">flumen</span><button type="button" className="world-icon-button" disabled={busy} onClick={hideAuth} aria-label="Close sign in"><Icon name="close" /></button></div>
    <h1>{title}</h1><p>{description}</p>
    <form className="access-email-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      {enteringCode ? <>
        <div className="access-email-destination"><strong>{sentTo}</strong><button className="access-text-button" type="button" aria-label="Use another email" disabled={busy} onClick={() => switchMode(purpose === "forget-password" ? "reset" : purpose === "email-verification" ? "password" : "code")}>Change email</button></div>
        <label className="access-visually-hidden" htmlFor="flumen-signin-code">Verification code</label>
        <div className="access-otp-control">
          <input ref={codeInput} id="flumen-signin-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => { const next = event.target.value.replace(/\D/g, "").slice(0, 6); setCode(next); setCodeCaret(Math.min(event.target.selectionStart ?? 0, next.length)); setError(""); }} onFocus={() => setCodeFocused(true)} onBlur={() => setCodeFocused(false)} onSelect={event => setCodeCaret(event.currentTarget.selectionStart ?? 0)} disabled={busy} required aria-describedby="flumen-code-help" aria-invalid={error ? true : undefined} />
          <div className="access-otp-slots" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <span key={index} className={codeFocused && index === Math.min(codeCaret, 5) ? "is-active" : ""}>{code[index] || (codeFocused && index === Math.min(codeCaret, 5) ? <i /> : "")}</span>)}</div>
        </div>
      </> : <>
        <label htmlFor="flumen-signin-email">Email</label>
        <input ref={emailInput} id="flumen-signin-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} required placeholder="you@example.com" />
      </>}
      {(mode === "password" || creatingPassword) && <>
        <label htmlFor="flumen-signin-password">{mode === "reset-code" ? "New password" : "Password"}</label>
        <div className="access-password-control"><input id="flumen-signin-password" type={showPassword ? "text" : "password"} autoComplete={creatingPassword ? "new-password" : "current-password"} minLength={creatingPassword ? 12 : undefined} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} required aria-describedby={creatingPassword ? "flumen-password-help" : undefined} /><button type="button" className="access-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} disabled={busy} onClick={() => setShowPassword(value => !value)}><Icon name="eye" /></button></div>
        {creatingPassword && <><small id="flumen-password-help">Use 12–128 characters. A long, unique passphrase works well.</small><label htmlFor="flumen-confirm-password">Confirm password</label><input id="flumen-confirm-password" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} required /></>}
      </>}
      {mode === "password" && <button className="access-text-button access-password-recovery" type="button" disabled={busy} onClick={() => switchMode("reset")}>Set or reset password</button>}
      <button className="world-button primary-world access-wide" type="submit" disabled={busy || (enteringCode ? code.length !== 6 : !email.trim())}>{busy ? "Please wait…" : mode === "password" ? "Sign in" : mode === "signup" ? "Create account" : mode === "reset-code" ? "Save password" : mode === "verify" ? "Verify and sign in" : "Send code"}</button>
      {enteringCode && <div className="access-email-actions"><button type="button" disabled={busy || secondsLeft > 0} onClick={() => void resendCode()}>{secondsLeft > 0 ? <>Resend in <span>{secondsLeft}s</span></> : "Resend code"}</button><small id="flumen-code-help">Your code expires in 10 minutes. Only the latest code works.</small></div>}
    </form>
    {notice && <p className="access-email-notice" role="status">{notice}</p>}
    {error && <p className="access-error" role="alert">{error}</p>}
    <div className="access-mode-actions">
      {mode === "password" ? <p>New to Flumen? <button type="button" disabled={busy} onClick={() => switchMode("signup")}>Create an account</button></p> : <button type="button" disabled={busy} onClick={() => switchMode("password")}>Back to password sign-in</button>}
    </div>
    {!enteringCode && <>
      <div className="access-divider"><span>or</span></div>
      {mode !== "code" && <button type="button" className="access-google access-code-option" disabled={busy} onClick={() => switchMode("code")}><Icon name="mail" />Sign in with a code</button>}
      <button type="button" className="access-google" disabled={busy} onClick={() => void google()}><GoogleMark />Continue with Google</button>
    </>}
    <TermsNotice onNavigate={hideAuth} />
    <div className="access-footer-links" onClick={hideAuth}><LegalLinks /></div>
  </dialog>;
}
