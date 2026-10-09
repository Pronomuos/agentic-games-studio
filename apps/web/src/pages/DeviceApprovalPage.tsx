import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PRODUCT_NAME } from "../lib/brand";
import { useAuth } from "../state/auth";

type DeviceStatus = {
  user_code: string;
  status: string;
  client_id?: string;
  client_name?: string;
  scope?: string;
  resources?: string[];
  expires_at?: string;
};

type DeviceResponse = Partial<DeviceStatus> & {
  error?: string;
  error_description?: string;
  message?: string;
};

const SCOPE_LABELS: Record<string, string> = {
  "games:read": "View your games",
  offline_access: "Stay connected until you revoke access",
};

/** Shown on approve screen only; write/publish are implied for the publishing tool. */
const HIDDEN_DEVICE_SCOPES = new Set(["games:write", "games:publish"]);

function friendlyDeviceError(raw: string, httpStatus?: number): string {
  if (httpStatus === 429 || raw.includes("too_many")) {
    return "Too many attempts. Wait a few minutes, then start sign-in again in your terminal.";
  }
  if (raw.includes("device_lookup") || raw.includes("not_found") || raw.includes("expired")) {
    return "This code is invalid or expired. Return to your terminal and start the connection again.";
  }
  if (raw.includes("device_action")) {
    return "We couldn’t save your choice. Refresh the page and try again.";
  }
  if (raw === "Failed to fetch" || raw.includes("NetworkError")) {
    return "Could not reach the server. Check your connection and try again.";
  }
  return "Something went wrong. Return to your terminal and start the connection again.";
}

async function responsePayload(response: Response): Promise<DeviceResponse> {
  const body = await response.text();
  if (!body) return {};
  try {
    return JSON.parse(body) as DeviceResponse;
  } catch {
    return {};
  }
}

export function DeviceApprovalPage() {
  const [params] = useSearchParams();
  const userCode = params.get("user_code") ?? params.get("userCode") ?? "";
  const { session, profile, loading, showAuth } = useAuth();
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [done, setDone] = useState(false);
  const [outcome, setOutcome] = useState<"approved" | "denied" | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!userCode) return;
    if (loading || !session) return;
    const controller = new AbortController();
    void fetch(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await responsePayload(response);
        if (!response.ok) {
          const raw = payload.error_description ?? payload.message ?? payload.error ?? "device_lookup_failed";
          throw new Error(friendlyDeviceError(raw, response.status));
        }
        setStatus(payload as DeviceStatus);
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        const message = err instanceof Error ? err.message : String(err);
        setError(message.includes("_") ? friendlyDeviceError(message) : message);
      });
    return () => controller.abort();
  }, [loading, userCode, session]);

  const approve = async (accept: boolean) => {
    if (!userCode || submitting) return;
    setError("");
    setSubmitting(true);
    try {
      const path = accept ? "/api/auth/device/approve" : "/api/auth/device/deny";
      const response = await fetch(path, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userCode }),
      });
      if (!response.ok) {
        const payload = await responsePayload(response);
        const raw = payload.error_description ?? payload.message ?? payload.error ?? "device_action_failed";
        setError(friendlyDeviceError(raw, response.status));
        return;
      }
      setOutcome(accept ? "approved" : "denied");
      setDone(true);
    } catch (err) {
      setError(friendlyDeviceError(err instanceof Error ? err.message : String(err)));
    } finally {
      setSubmitting(false);
    }
  };

  const pendingApproval = !done && !loading && !error && session && status?.status === "pending";
  const clientName = status?.client_name?.trim() || "Flumen Publish";
  const requestedScopes = (status?.scope ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .filter((scope) => !HIDDEN_DEVICE_SCOPES.has(scope))
    .map((scope) => SCOPE_LABELS[scope] ?? scope);
  const accountLabel = profile?.handle ? `@${profile.handle}` : session?.user?.email;

  return (
    <div className="page connect-page">
      <section className="connect-card device-card">
        {done ? (
          <>
            <h1>{outcome === "denied" ? "Request denied" : `${clientName} is connected`}</h1>
            <p>{outcome === "denied"
              ? "No access was granted. You can close this tab."
              : "You can close this tab and return to your terminal or AI assistant to continue."}</p>
          </>
        ) : loading ? (
          <>
            <h1>Connecting</h1>
            <p className="connect-muted">Loading authorization details…</p>
          </>
        ) : error ? (
          <>
            <h1>Couldn’t connect</h1>
            <p className="error-text">{error}</p>
          </>
        ) : !session ? (
          <>
            <h1>Sign in to connect</h1>
            <p className="connect-muted">You or your AI assistant on your computer.</p>
            <button className="primary wide" type="button" onClick={() => showAuth()}>
              Sign in to {PRODUCT_NAME}
            </button>
          </>
        ) : !userCode ? (
          <>
            <h1>Invalid link</h1>
            <p className="connect-muted">Return to your terminal and start the connection again.</p>
          </>
        ) : pendingApproval ? (
          <>
            <h1>Connect {clientName}?</h1>
            <p className="device-code-caption">Confirmation code</p>
            <p className="device-code" aria-label="Confirmation code">{userCode}</p>
            <div className="device-card-notes">
              {requestedScopes.length > 0 && (
                <>
                  <p>This will allow it to:</p>
                  <ul className="device-scope-list">
                    {requestedScopes.map((scope) => <li key={scope}>{scope}</li>)}
                  </ul>
                </>
              )}
              {accountLabel && <p>Signed in as {accountLabel}</p>}
            </div>
            <div className="device-actions">
              <button className="primary wide" type="button" disabled={submitting} onClick={() => void approve(true)}>
                {submitting ? "Authorizing…" : `Authorize ${clientName}`}
              </button>
              <button className="secondary wide" type="button" disabled={submitting} onClick={() => void approve(false)}>
                Deny
              </button>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
