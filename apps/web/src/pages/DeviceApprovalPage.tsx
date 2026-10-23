import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DeviceLookupError, loadDeviceStatus, type DeviceStatus } from "../lib/device-approval";
import { PRODUCT_NAME } from "../lib/brand";
import { useAuth } from "../state/auth";

export function DeviceApprovalPage() {
  const [params] = useSearchParams();
  const userCode = params.get("user_code") ?? params.get("userCode") ?? "";
  const { session, loading, showAuth } = useAuth();
  const userId = session?.user.id;
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const authPrompted = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(false);
  const [retryAfter, setRetryAfter] = useState(0);

  useEffect(() => {
    if (!userCode || loading) return;
    if (!userId) {
      if (!authPrompted.current) {
        authPrompted.current = true;
        showAuth();
      }
      return;
    }
    authPrompted.current = false;
  }, [userCode, userId, loading, showAuth]);

  useEffect(() => {
    setStatus(null);
    setDone(false);
    setError("");
    setRetryAfter(0);
    if (!userCode || !userId) { setChecking(false); return; }
    let active = true;
    setChecking(true);
    void loadDeviceStatus(userId, userCode)
      .then(next => { if (active) setStatus(next); })
      .catch(err => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        if (err instanceof DeviceLookupError) setRetryAfter(err.retryAfter);
      })
      .finally(() => { if (active) setChecking(false); });
    // Keep the shared request alive across StrictMode remounts; ignore stale results.
    return () => { active = false; };
  }, [userCode, userId, attempt]);

  useEffect(() => {
    if (!retryAfter) return;
    const timer = setTimeout(() => setRetryAfter(0), retryAfter * 1000);
    return () => clearTimeout(timer);
  }, [retryAfter]);

  const approve = async (accept: boolean) => {
    if (!userCode) return;
    setError("");
    const path = accept ? "/api/auth/device/approve" : "/api/auth/device/deny";
    const response = await fetch(path, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userCode }),
    });
    if (!response.ok) {
      const payload = await response.json() as { error?: string; error_description?: string; message?: string };
      setError(payload.error_description ?? payload.message ?? payload.error ?? "device_action_failed");
      return;
    }
    setDone(true);
  };

  const clientLabel = status?.client_name ?? "Flumen Publish";

  return (
    <div className="page connect-page">
      <section className="connect-card">
        <span className="eyebrow">CLI LOGIN</span>
        <h1>{done ? "Device approved" : "Approve CLI access?"}</h1>
        {!done && (
          <p>
            Verify this request looks right before you allow access to your {PRODUCT_NAME} account
            (Games Upload scopes).
          </p>
        )}
        <p>{done ? `Return to your terminal — ${PRODUCT_NAME} CLI will finish login.` : <>Code <b>{userCode || "…"}</b></>}</p>
        {error && <p className="error-text">{error}</p>}
        {error && userId && !status && <button className="secondary wide" disabled={checking || retryAfter > 0} onClick={() => setAttempt(value => value + 1)}>Try again</button>}
        {!session ? (
          <button className="primary wide" onClick={() => showAuth()}>Sign in to continue</button>
        ) : !done && status?.status === "pending" ? (
          <div className="scope-list">
            <div>Client: {clientLabel}</div>
            {status.client_id && <div>Client ID: {status.client_id}</div>}
            {status.scope && <div>Scopes: {status.scope}</div>}
            <button className="primary wide" onClick={() => void approve(true)}>Allow</button>
            <button className="secondary wide" onClick={() => void approve(false)}>Deny</button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
