import { useState, type FormEvent } from "react";
import { authApi } from "../lib/api";
import { useAuth } from "../state/auth";
import { PRODUCT_MARK, PRODUCT_WORDMARK } from "../lib/brand";

type Mode = "signin" | "signup" | "verify" | "forgot" | "reset";

export function AuthModal() {
  const { modalOpen, hideAuth, completeAuth } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  if (!modalOpen) return null;
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (mode === "signin") { await authApi.signIn(email, password); await completeAuth(); }
      else if (mode === "signup") { await authApi.signUp(name, email, password); await authApi.sendOtp(email); setMode("verify"); }
      else if (mode === "verify") { await authApi.verifyEmail(email, otp); await authApi.signIn(email, password); await completeAuth(); }
      else if (mode === "forgot") { await authApi.sendOtp(email, "forget-password"); setMode("reset"); }
      else { await authApi.resetPassword(email, otp, password); await authApi.signIn(email, password); await completeAuth(); }
    } catch (cause) { setError(cause instanceof Error ? cause.message.replaceAll("_", " ") : "Could not sign in"); }
    finally { setBusy(false); }
  };
  const google = async () => { setBusy(true); try { const result = await authApi.google(); if (result.url) window.location.assign(result.url); } catch { setError("Google sign-in is unavailable"); setBusy(false); } };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) hideAuth(); }}>
    <section className="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-title">
      <button className="modal-close" onClick={hideAuth} aria-label="Close">×</button>
      <div className="auth-brand"><span className="brand-cube">{PRODUCT_MARK}</span> {PRODUCT_WORDMARK}</div>
      <h1 id="auth-title">{mode === "signin" ? "Welcome back" : mode === "signup" ? "Create account" : mode === "verify" ? "Verify your email" : mode === "forgot" ? "Reset access" : "New password"}</h1>
      <p>{mode === "verify" || mode === "reset" ? `We sent a six-digit code to ${email}` : "Play, comment, and publish your games."}</p>
      {(mode === "signin" || mode === "signup") && <><button className="google-button" disabled={busy} onClick={google}><span>G</span> Continue with Google</button><div className="separator"><span>or</span></div></>}
      <form onSubmit={submit}>
        {mode === "signup" && <label>Name<input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Display name" /></label>}
        {(mode !== "verify" && mode !== "reset") && <label>Email<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></label>}
        {(mode === "signin" || mode === "signup" || mode === "reset") && <label>{mode === "reset" ? "New password" : "Password"}<input required minLength={8} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" /></label>}
        {(mode === "verify" || mode === "reset") && <label>Code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} className="otp-input" placeholder="000000" /></label>}
        {error && <div className="form-error">{error}</div>}
        <button className="primary wide" disabled={busy}>{busy ? "Please wait…" : mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : mode === "forgot" ? "Send code" : mode === "verify" ? "Confirm" : "Update password"}</button>
      </form>
      <div className="auth-switch">
        {mode === "signin" ? <><button onClick={() => setMode("forgot")}>Forgot password?</button><button onClick={() => setMode("signup")}>No account? Sign up</button></> : <button onClick={() => setMode("signin")}>Already have an account? Sign in</button>}
      </div>
    </section>
  </div>;
}
