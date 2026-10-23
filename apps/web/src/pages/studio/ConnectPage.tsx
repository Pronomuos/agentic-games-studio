import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { PRODUCT_NAME } from "../../lib/brand";

export function ConnectPage() {
  const [params] = useSearchParams();
  const legacyCode = params.get("code");
  const userCode = params.get("user_code") ?? params.get("userCode") ?? legacyCode;
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");

  if (userCode) {
    return <Navigate to={`/device?user_code=${encodeURIComponent(userCode)}`} replace />;
  }

  const agentInstructions = `Upload this game to the ${PRODUCT_NAME} platform via the @flumen-publish/games CLI (flumen-publish).`;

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

  return (
    <div className="page connect-page publish-choice-page">
      <header className="publish-choice-heading">
        <h1>Publish a game</h1>
        <p>Add your game to {PRODUCT_NAME} with the flumen-publish CLI.</p>
      </header>

      <div className="publish-choice-grid">
        <section className="publish-choice-card publish-choice-agent">
          <div>
            <h2>Use your AI assistant</h2>
            <p>Just ask your AI assistant to publish the game for you. It will use flumen-publish to upload and publish it.</p>
          </div>

          <button className="publish-copy-button" type="button" onClick={() => void copyAgentInstructions()}>
            {copyState === "copied" ? "Copied ✓" : copyState === "error" ? "Could not copy" : "Copy instructions for AI"}
          </button>
        </section>
      </div>
    </div>
  );
}
