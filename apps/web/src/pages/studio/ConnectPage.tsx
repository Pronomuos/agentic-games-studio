import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { PRODUCT_NAME } from "../../lib/brand";

export function ConnectPage() {
  const [params] = useSearchParams();
  const legacyCode = params.get("code");
  const userCode = params.get("user_code") ?? params.get("userCode") ?? legacyCode;
  const [archive, setArchive] = useState<File | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");

  if (userCode) {
    return <Navigate to={`/device?user_code=${encodeURIComponent(userCode)}`} replace />;
  }

  const agentInstructions = `Publish this game on ${PRODUCT_NAME}.

Use Flumen Games Upload CLI from this project:
1. Find the production build directory that contains index.html.
2. Run: npx @flumen-publish/games login
3. Approve the device in your browser when prompted (Flumen Studio / CLI login page).
4. Run: flumen-publish games publish --dir <build-directory> --title "<game title>"
5. If validation fails, fix the build and retry.

When publishing succeeds, give me the public ${PRODUCT_NAME} URL.`;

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
            <p>Just ask your AI assistant to publish the game for you. It will use the Flumen Publish CLI to upload and publish it.</p>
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
