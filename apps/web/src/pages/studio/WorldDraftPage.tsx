import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { GameCoverPlaceholder } from "../../components/GameCoverPlaceholder";
import { api, ApiError } from "../../lib/api";
import { draftInstructions, type WorldDraftDetails } from "../../lib/world-drafts";

type Fields = { title: string; description: string; visibility: "public" | "unlisted" };
const fieldsOf = (d: WorldDraftDetails): Fields => ({ title: d.title, description: d.description, visibility: d.visibility });
const same = (a: Fields, b: Fields) => JSON.stringify(a) === JSON.stringify(b);
const errors: Record<string, string> = {
  draft_conflict: "This draft changed in another window or through your agent. Your text is still here. Reload the latest draft before saving again.",
  draft_already_published: "This draft has already been published. Upload a new build to make another update.",
  invalid_video: "Choose an MP4 (H.264) or WebM video, up to 60 seconds and 100 MB.",
  invalid_media: "Couldn't read this file. Check its format and try again.",
  draft_incomplete: "Add a title, your story and a video, and wait for the world to finish processing.",
};

export function WorldDraftPage() {
  const { gameId = "" } = useParams(); const navigate = useNavigate();
  const base = `/api/studio/games/${encodeURIComponent(gameId)}/draft`;
  const [draft, setDraft] = useState<WorldDraftDetails | null>(null);
  const [fields, setFields] = useState<Fields>({ title: "", description: "", visibility: "unlisted" });
  const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(""); const [saved, setSaved] = useState("All changes saved");
  const [copied, setCopied] = useState(false); const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [testing, setTesting] = useState(false); const [testFailed, setTestFailed] = useState(false);
  const draftRef = useRef(draft); const fieldsRef = useRef(fields); const running = useRef<Promise<unknown> | null>(null);
  const busyRef = useRef(false); const conflictRef = useRef(false); const alive = useRef(true);
  const videoInput = useRef<HTMLInputElement>(null); const coverInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null); const viewport = useRef<HTMLDivElement>(null);
  draftRef.current = draft; fieldsRef.current = fields;
  function accept(d: WorldDraftDetails) { draftRef.current = d; setDraft(d); }
  const report = (e: unknown) => { if (!alive.current) return; const code = e instanceof ApiError ? e.code : ""; setError(errors[code] ?? "Couldn't save your changes. Your text is still here — try again."); if (code === "draft_conflict" || code === "draft_already_published") { conflictRef.current = true; setConflict(true); } };
  useEffect(() => {
    alive.current = true; let active = true; setLoading(true); setError("");
    api<WorldDraftDetails>(base).then(d => { if (active) { accept(d); fieldsRef.current = fieldsOf(d); setFields(fieldsOf(d)); } }).catch(() => { if (active) setError("Couldn't load this draft. It may belong to another account."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; alive.current = false; };
  }, [base]);
  const save = useCallback(async (): Promise<boolean> => {
    if (running.current) await running.current;
    const d = draftRef.current;
    if (!d || conflictRef.current) return false;
    if (same(fieldsRef.current, fieldsOf(d))) return true;
    const snapshot = { ...fieldsRef.current };
    const task = (async () => {
      setSaved("Saving…");
      try { const next = await api<WorldDraftDetails>(base, { method: "PATCH", body: JSON.stringify({ version: d.version, ...snapshot }) }); if (alive.current) { accept(next); setSaved(same(fieldsRef.current, snapshot) ? "All changes saved" : "Unsaved changes"); setError(""); } return true; }
      catch (e) { report(e); setSaved("Changes not saved"); return false; }
    })();
    running.current = task;
    try { return await task; } finally { if (running.current === task) running.current = null; }
  }, [base]);
  useEffect(() => {
    if (!draft || busy || conflict || draft.published || same(fields, fieldsOf(draft))) return;
    const timer = setTimeout(() => void save(), 800); return () => clearTimeout(timer);
  }, [fields, draft, busy, conflict, save]);
  useEffect(() => {
    const timer = setInterval(() => { const d = draftRef.current; if (!d || busyRef.current || running.current || conflictRef.current || !same(fieldsRef.current, fieldsOf(d))) return;
      void api<WorldDraftDetails>(base).then(next => { if (!alive.current || busyRef.current || running.current || !same(fieldsRef.current, fieldsOf(draftRef.current!))) return; accept(next); fieldsRef.current = fieldsOf(next); setFields(fieldsOf(next)); }).catch(() => {});
    }, 4000); return () => clearInterval(timer);
  }, [base]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { const d = draftRef.current; if (running.current || busyRef.current || d && !same(fieldsRef.current, fieldsOf(d))) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, []);
  async function reload(keepText: boolean) {
    try {
      const previous = draftRef.current ? fieldsOf(draftRef.current) : fieldsRef.current;
      const local = { ...fieldsRef.current };
      const d = await api<WorldDraftDetails>(base);
      const merged = keepText ? {
        title: local.title !== previous.title ? local.title : d.title,
        description: local.description !== previous.description ? local.description : d.description,
        visibility: local.visibility !== previous.visibility ? local.visibility : d.visibility,
      } : fieldsOf(d);
      accept(d); fieldsRef.current = merged; setFields(merged);
      setConflict(false); conflictRef.current = false; setError(""); setSaved(keepText ? "Latest draft loaded · Your edits kept" : "All changes saved");
    }
    catch (e) { report(e); }
  }
  async function upload(kind: "video" | "cover", file?: File | Blob) {
    if (!file || busyRef.current) return;
    if (file.size > (kind === "video" ? 100 : 10) * 1024 * 1024) { setError(`Choose a file under ${kind === "video" ? 100 : 10} MB.`); return; }
    if (!(kind === "video" ? ["video/mp4", "video/webm"] : ["image/png", "image/jpeg", "image/webp"]).includes(file.type)) { setError("Choose a supported file format."); return; }
    busyRef.current = true; setBusy(kind === "video" ? "Uploading and checking video…" : "Saving cover…"); setError("");
    try { if (!await save()) return;
      const next = await api<WorldDraftDetails>(`${base}/${kind}`, { method: "PUT", headers: { "Content-Type": file.type, "X-Draft-Version": String(draftRef.current!.version), "X-File-Name": encodeURIComponent(file instanceof File ? file.name : "cover.png") }, body: file });
      if (alive.current) { accept(next); setSaved("All changes saved"); }
    } catch (e) { report(e); } finally { busyRef.current = false; if (alive.current) setBusy(""); }
  }
  async function chooseFrame() {
    const el = video.current; if (!el || !el.videoWidth) return;
    try { const canvas = document.createElement("canvas"); canvas.width = el.videoWidth; canvas.height = el.videoHeight; canvas.getContext("2d")!.drawImage(el, 0, 0); const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png")); if (blob) await upload("cover", blob); }
    catch { setError("Couldn't use this frame. You can upload a cover image instead."); }
  }
  async function finish(publish: boolean) {
    if (busyRef.current) return; busyRef.current = true; setBusy(publish ? "Publishing…" : "Saving…");
    try { if (!await save()) return;
      if (!publish) { navigate("/workspace?filter=drafts"); return; }
      const result = await api<{ publicUrl: string }>(`${base}/publish`, { method: "POST", body: JSON.stringify({ version: draftRef.current!.version }) });
      navigate(new URL(result.publicUrl, window.location.origin).pathname);
    } catch (e) { report(e); } finally { busyRef.current = false; if (alive.current) setBusy(""); }
  }
  if (loading) return <div className="world-empty" role="status">Loading your draft…</div>;
  if (!draft) return <div className="world-empty" role="alert"><h1>Couldn't open this draft</h1><p>{error}</p><Link to="/workspace" className="world-button">Back to Workspace</Link></div>;
  const buildReady = draft.buildStatus === "ready" && Boolean(draft.previewUrl);
  const ready = buildReady && Boolean(fields.title.trim() && fields.description.trim() && draft.video) && !draft.published;
  return <div className="draft-page">
    <nav className="draft-breadcrumb"><Link to="/workspace?filter=drafts">Workspace</Link><span>/</span><span>Drafts</span></nav>
    <header className="draft-heading"><div><h1>{draft.isUpdate ? "Finish your update" : "Finish your world"}</h1><span className="draft-badge">{draft.published ? "Published" : "Draft"}</span></div><span role="status">{busy || saved}</span></header>
    <div className="draft-uploaded"><Icon name="check" /><div><strong>Your world was uploaded by your agent.</strong><p>{draft.isUpdate ? "Your published world stays available while you prepare this update." : "Add the details and a video preview, then publish when you're ready."}</p></div></div>
    {draft.published && <p className="draft-error">This revision has been published. Upload a new draft to prepare another update.</p>}
    {error && <div className="draft-error" role="alert"><p>{error}</p>{conflict ? <div><button className="world-button" onClick={() => void reload(true)}>Reload latest · keep my text</button><button className="world-button" onClick={() => void reload(false)}>Use latest draft</button></div> : <button className="world-button" onClick={() => void save()}>Retry saving</button>}</div>}
    <div className="draft-columns"><section className="draft-form" aria-label="World details"><fieldset disabled={Boolean(busy) || draft.published}>
      <label>World title<input aria-label="World title" maxLength={100} value={fields.title} onChange={e => { setFields({ ...fields, title: e.target.value }); setSaved("Unsaved changes"); }} placeholder="Give your world a name" /></label>
      <label>Your story<textarea aria-label="Your story" rows={5} maxLength={10000} value={fields.description} onChange={e => { setFields({ ...fields, description: e.target.value }); setSaved("Unsaved changes"); }} placeholder="What did you make? What would you like to share?" /></label>
      <div className="draft-field-heading"><strong>Video preview</strong>{draft.video && <button type="button" className="draft-text-button" onClick={() => videoInput.current?.click()}>Replace video</button>}</div>
      <input ref={videoInput} className="draft-hidden" type="file" accept="video/mp4,video/webm" aria-label="Upload video preview" onChange={e => { void upload("video", e.target.files?.[0]); e.target.value = ""; }} />
      {draft.video ? <div className="draft-video"><video ref={video} crossOrigin="anonymous" controls playsInline preload="metadata" src={draft.video.url} /><p>{draft.video.name} <span>{Math.round(draft.video.duration)}s · Video ready</span></p><button type="button" className="world-button" onClick={() => void chooseFrame()}>Use current frame as cover</button></div> : <div className="draft-video-upload" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!busy && !draft.published) void upload("video", e.dataTransfer.files[0]); }}><Icon name="video" /><strong>Add a short video of your world</strong><p>This is what people see before they open it.</p><button type="button" className="world-button" onClick={() => videoInput.current?.click()}>Upload video</button><small>MP4 (H.264) or WebM · Up to 60 seconds · 100 MB</small></div>}
      <div className="draft-field-heading"><strong>Cover image</strong><button type="button" className="draft-text-button" onClick={() => coverInput.current?.click()}>Choose image</button></div>
      <input ref={coverInput} className="draft-hidden" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload cover image" onChange={e => { void upload("cover", e.target.files?.[0]); e.target.value = ""; }} />
      <div className="draft-cover-row"><div>{draft.coverUrl ? <img src={draft.coverUrl} alt="World cover" /> : <GameCoverPlaceholder title={fields.title || "Your world"} gameId={gameId} />}</div><p>Choose a frame from your video or upload an image.</p></div>
      <label className="draft-visibility">Who can open it after publishing?<select value={fields.visibility} onChange={e => setFields({ ...fields, visibility: e.target.value as Fields["visibility"] })}><option value="unlisted">Anyone with the link</option><option value="public">Public · appears in Explore</option></select></label>
    </fieldset></section>
    <aside className="draft-preview"><div className="draft-panel-title"><strong>Uploaded world</strong><span>{buildReady ? "✓ Ready to explore" : draft.buildStatus === "failed" ? "Build failed" : "Processing…"}</span></div>
      <div ref={viewport} className="draft-world-viewport">{testing && draft.previewUrl ? <iframe key={draft.previewUrl} title="Test uploaded world" src={draft.previewUrl} sandbox={`allow-scripts allow-pointer-lock${draft.previewIsolated ? " allow-same-origin" : ""}`} allow="fullscreen; autoplay" allowFullScreen /> : draft.coverUrl ? <img src={draft.coverUrl} alt="Uploaded world preview" /> : <GameCoverPlaceholder title={fields.title || "Your world"} gameId={gameId} />}
      <div className="draft-world-controls"><button className="world-button" disabled={!buildReady} onClick={() => { setTesting(!testing); setTestFailed(false); }}>{testing ? "Close test" : "Test world"}<Icon name="play" /></button><button className="world-icon-button" aria-label="Expand uploaded world" disabled={!buildReady} onClick={() => { setTesting(true); void viewport.current?.requestFullscreen().catch(() => setTestFailed(true)); }}><Icon name="fullscreen" /></button></div></div>
      <p className="draft-muted">Try your world before sharing it.</p>{testFailed && <p className="draft-error">Fullscreen is unavailable. You can test the world in this preview.</p>}{draft.buildError && <p className="draft-error" role="alert">{draft.buildError}</p>}
      <section className="draft-agent"><Icon name="spark" /><div><h2>Prefer to finish with your agent?</h2><p>Copy the instructions into your agent to help with the title, story and video preview.</p><div><button className="world-button" onClick={() => { void navigator.clipboard.writeText(draftInstructions(gameId)).then(() => setCopied(true)).catch(() => setInstructionsOpen(true)); }}><Icon name="copy" />{copied ? "Copied" : "Copy instructions"}</button><button className="draft-text-button" aria-expanded={instructionsOpen} onClick={() => setInstructionsOpen(!instructionsOpen)}>View instructions →</button></div><small>Your world stays a draft until you publish.</small></div></section>
      {instructionsOpen && <textarea className="draft-instructions" aria-label="Agent instructions" readOnly rows={10} value={draftInstructions(gameId)} />}
      <section className="draft-readiness"><h2>Ready to publish</h2>{[["Title", Boolean(fields.title.trim()), fields.title.trim() || "Add a title"], ["Your story", Boolean(fields.description.trim()), fields.description.trim() ? "Your story added" : "Add a little context"], ["Video preview", Boolean(draft.video), draft.video ? "Video ready" : "Add a video to continue"]].map(([label, done, hint]) => <div key={String(label)}><span className={done ? "is-ready" : ""}>{done ? <Icon name="check" /> : "○"}</span><span>{label}</span><small>{hint}</small></div>)}</section>
    </aside></div>
    <footer className="draft-footer"><span><Icon name="lock" />{draft.isUpdate ? "Draft update · Only you can see these changes" : "Saved as draft · Only you can see this"}</span><div><button className="world-button" disabled={Boolean(busy)} onClick={() => void finish(false)}>Save and close</button><button className="world-button primary-world" disabled={!ready || Boolean(busy) || conflict} onClick={() => void finish(true)}>{busy === "Publishing…" ? busy : draft.isUpdate ? "Publish update" : "Publish world"}</button></div></footer>
  </div>;
}
