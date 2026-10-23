import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PRODUCT_NAME } from "../lib/brand";
import { useAuth } from "../state/auth";

type DeviceStatus = { user_code: string; status: string; client_id?: string; scope?: string; client_name?: string };

export function DeviceApprovalPage() {
  const [params] = useSearchParams();
  const userCode = params.get("user_code") ?? params.get("userCode") ?? "";
  const { session, showAuth } = useAuth();
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const authPrompted = useRef(false);

  useEffect(() => {
    if (!userCode) return;
    if (!session) {
      if (!authPrompted.current) {
        authPrompted.current = true;
        showAuth();
      }
      return;
    }
    authPrompted.current = false;
    const controller = new AbortController();
    void fetch(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json() as DeviceStatus & {
          error?: string;
          error_description?: string;
          message?: string;
        };
        if (!response.ok) {
          if (response.status === 429) {
            throw new Error("too_many_requests — подождите несколько минут и запустите flumen-publish login снова");
          }
          throw new Error(
            payload.error_description
            ?? payload.message
            ?? payload.error
            ?? "device_lookup_failed",
          );
        }
        setStatus(payload);
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, [userCode, session, showAuth]);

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
