import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../Icon";
import type { WorkspaceWorld } from "../../lib/workspace";

export function PublishWorldDialog({ world, onClose }: { world: WorkspaceWorld; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  const [visibility, setVisibility] = useState(world.visibility === "public" ? "public" : "unlisted");
  useEffect(() => { const el = dialog.current; el?.showModal(); return () => el?.close(); }, []);
  const instructions = `Upload a draft update of my existing Flumen world ${JSON.stringify(world.title)}.\n\n1. Find the production build directory containing index.html.\n2. Run npx @flumen-publish/games@3 login and let me approve the login.\n3. Run npx @flumen-publish/games@3 games upload --game ${JSON.stringify(world.id)} --dir <build-directory> --visibility ${visibility}\n4. Keep this world ID so its link and comments stay together. If replacing the cover, add --thumbnail <cover-path>.\n5. Wait for the draft to be ready, then give me the editor URL. Keep it as a draft; I will click Publish world myself.\n\nThe existing world remains available while the new build is processed.`;
  async function copy() { try { await navigator.clipboard.writeText(instructions); setCopied(true); setError(false); } catch { setError(true); } }
  return <dialog ref={dialog} className="world-dialog workspace-publish-dialog" aria-labelledby="workspace-publish-title" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="world-dialog-heading"><h2 id="workspace-publish-title">{world.publishedAt ? "Publish an update" : "Publish this world"}</h2><button type="button" className="world-icon-button" onClick={onClose} aria-label="Close publish instructions"><Icon name="close" /></button></div>
    <p>Send these instructions to the AI assistant working on <strong>{world.title}</strong>. It will upload your build to this same world.</p>
    <label>Who can open the published build?<select value={visibility} onChange={(event) => { setVisibility(event.target.value); setCopied(false); }}><option value="public">Public — visible in Explore</option><option value="unlisted">Anyone with the link</option></select></label>
    <div className="workspace-publish-explanation"><Icon name="info" /><span>Details are saved here. Publishing replaces the interactive build and keeps your world's link and comments.</span></div>
    <details><summary>View instructions</summary><textarea readOnly rows={10} value={instructions} aria-label="Publish instructions" /></details>
    {error && <p className="workspace-error" role="alert">Couldn't copy. Open the instructions above and copy them manually.</p>}
    <div className="world-dialog-actions"><button type="button" className="world-button" onClick={onClose}>Close</button><button type="button" className="world-button primary-world" onClick={() => void copy()}>{copied ? <><Icon name="check" />Copied</> : "Copy instructions for AI"}</button></div>
    <Link className="world-publish-upload-instead" to={`/workspace/publish?world=${encodeURIComponent(world.id)}`} onClick={onClose}>Upload an archive instead<Icon name="arrow" /></Link>
  </dialog>;
}
