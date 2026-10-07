import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { PRODUCT_NAME } from "../../lib/brand";
import { api } from "../../lib/api";
import { useAuth } from "../../state/auth";

type Authorization = { deviceName: string; scopes: string[]; expiresAt: string };

export function ConnectPage() {
  const [params] = useSearchParams();
  const code = params.get("code");
  const { session, showAuth } = useAuth();
  const navigate = useNavigate();
  const [authorization, setAuthorization] = useState<Authorization | null>(null);
  const [approved, setApproved] = useState(false);
  useEffect(() => {
    if (code && session) void api<Authorization>(`/api/studio/authorizations/${encodeURIComponent(code)}`).then(setAuthorization);
  }, [code, session]);
  const approve = async () => {
    if (!session) return showAuth(approve);
    await api(`/api/studio/authorizations/${encodeURIComponent(code!)}/approve`, { method: "POST", body: "{}" });
    setApproved(true);
  };
  if (code) return (
    <div className="page connect-page"><section className="connect-card">
      <span className="connect-icon">⌁</span><span className="eyebrow">DEVICE AUTHORIZATION</span>
      <h1>{approved ? "Device connected" : "Allow publishing?"}</h1>
      <p>{approved ? "Return to Codex or Claude — the connection is ready." : <>Device <b>{authorization?.deviceName ?? "your agent"}</b> is requesting access to {PRODUCT_NAME}.</>}</p>
      {!approved && <div className="scope-list"><div>✓ View your games</div><div>✓ Create and update drafts</div><div>✓ Publish new releases</div></div>}
      {!session ? <button className="primary wide" onClick={() => showAuth()}>Sign in to continue</button>
        : !approved ? <button className="primary wide" disabled={!authorization} onClick={approve}>Allow this device</button>
          : <button className="secondary wide" onClick={() => navigate("/studio")}>Go to Studio</button>}
    </section></div>
  );

  const config = `{
  "mcpServers": {
    "flumen": {
      "command": "npx",
      "args": ["-y", "@flumen/creator-tools", "mcp"]
    }
  }
}`;
  return (
    <div className="page connect-page">
      <div className="connect-hero"><span className="eyebrow">PUBLISH FROM YOUR AGENT</span><h1>From code to players<br />in one flow.</h1><p>Connect {PRODUCT_NAME} to Codex, Claude, or any MCP client. Your agent packages the build, uploads it, waits for validation, and publishes the game.</p></div>
      <div className="connect-steps">
        <section><span className="step-number">1</span><h2>Add MCP</h2><p>Copy this config into your agent settings.</p><pre><code>{config}</code><button onClick={() => navigator.clipboard.writeText(config)}>Copy</button></pre></section>
        <section><span className="step-number">2</span><h2>Ask it to connect</h2><p>Tell your agent in plain language:</p><blockquote>{`“Connect to ${PRODUCT_NAME} and publish this game.”`}</blockquote></section>
        <section><span className="step-number">3</span><h2>Confirm the device</h2><p>Your agent will share a link. Open it, review permissions — and the game appears in Studio.</p><div className="supported"><span>CODEX</span><span>CLAUDE</span><span>CURSOR</span><span>MCP</span></div></section>
      </div>
      <div className="cli-note"><b>Prefer the terminal?</b><code>npx @flumen/creator-tools login</code><code>flumen publish --dir ./dist --title "My Game"</code></div>
    </div>
  );
}
