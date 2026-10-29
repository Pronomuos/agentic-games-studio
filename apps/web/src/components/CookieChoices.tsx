import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import "../styles/privacy.css";

export function CookieChoices() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { pathname } = useLocation();
  useEffect(() => {
    let active = true;
    const load = () => { void api<{ choice: boolean | null }>("/api/privacy/measurement").then(value => { if (active) setShow(value.choice === null); }).catch(() => undefined); };
    load(); window.addEventListener("flumen:cookie-choice", load);
    return () => { active = false; window.removeEventListener("flumen:cookie-choice", load); };
  }, []);
  async function choose(enabled: boolean) {
    setBusy(true); setError("");
    try {
      await api("/api/privacy/measurement", { method: "POST", body: JSON.stringify({ enabled }) });
      setShow(false); window.dispatchEvent(new Event("flumen:cookie-choice"));
    } catch { setError("Could not save your choice. Please try again. Optional counting remains off until a choice is saved."); }
    finally { setBusy(false); }
  }
  if (!show || pathname === "/settings/privacy") return null;
  return <aside className="cookie-choices" aria-label="Cookie choices"><div><strong>Your cookie choices</strong><p>Essential cookies keep sign-in working. Allow optional launch counting to help creation authors understand usage. <Link to="/cookies">Cookie policy</Link></p>{error && <p role="alert">{error}</p>}</div><div className="cookie-choice-actions"><button className="world-button" disabled={busy} onClick={() => void choose(false)}>Essential only</button><button className="world-button" disabled={busy} onClick={() => void choose(true)}>Allow launch counting</button></div></aside>;
}
