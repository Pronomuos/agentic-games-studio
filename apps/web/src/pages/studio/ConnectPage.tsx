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
  const [archive, setArchive] = useState<File | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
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

  const agentInstructions = `Publish this game on Flumen.

Use Flumen Creator Tools from this project:
1. Find the production build directory that contains index.html.
2. Run: npx -y @flumen/creator-tools login
3. Give me the verification link and wait for me to approve the device.
4. Run: npx -y @flumen/creator-tools publish --dir <build-directory> --title "<game title>"
5. If validation fails, fix the build and retry.

When publishing succeeds, give me the public Flumen URL.`;

  const copyAgentInstructions = async () => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(agentInstructions);
      else {
        const textarea = document.createElement("textarea");
        textarea.value = agentInstructions;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.left = "-9999px";
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        textarea.remove();
        if (!copied) throw new Error("copy_failed");
      }
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 1800);
    } catch {
      setCopyState("error");
    }
  };

  const archiveSize = archive
    ? archive.size >= 1024 * 1024
      ? `${(archive.size / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(archive.size / 1024))} KB`
    : null;

  return (
    <div className="page connect-page publish-choice-page">
      <header className="publish-choice-heading">
        <h1>Publish a game</h1>
        <p>Choose a way to add your game to {PRODUCT_NAME}.</p>
      </header>

      <div className="publish-choice-grid">
        <section className="publish-choice-card publish-choice-agent">
          <div>
            <h2>Use your AI assistant</h2>
            <p>Just ask your AI assistant to publish the game for you. It will use the Flumen CLI to upload and publish it.</p>
          </div>

          <button className="publish-copy-button" type="button" onClick={() => void copyAgentInstructions()}>
            {copyState === "copied" ? "Copied ✓" : copyState === "error" ? "Could not copy" : "Copy instructions for AI"}
          </button>
        </section>

        <section className="publish-choice-card publish-choice-archive">
          <div>
            <h2>Upload an archive</h2>
            <p>Choose a ZIP archive with <code>index.html</code> at its root.</p>
          </div>

          <label className="publish-archive-picker">
            <input
              type="file"
              accept=".zip,application/zip"
              onChange={(event) => setArchive(event.target.files?.[0] ?? null)}
            />
            <span>{archive ? "Choose another file" : "Choose ZIP file"}</span>
          </label>

          {archive && (
            <div className="publish-selected-file">
              <span className="publish-file-mark">ZIP</span>
              <span><b>{archive.name}</b><small>{archiveSize}</small></span>
              <button type="button" onClick={() => setArchive(null)} aria-label="Remove selected archive">×</button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
