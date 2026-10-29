import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { GameCoverPlaceholder } from "../../components/GameCoverPlaceholder";
import { PublishSteps } from "../../components/worlds/PublishSteps";
import { CreationViewport } from "../../components/worlds/CreationViewport";
import { DeleteGameButton } from "../../components/worlds/DeleteGameButton";
import { api, ApiError } from "../../lib/api";
import type { WorldDraftDetails } from "../../lib/world-drafts";

type Fields = { title: string; description: string; visibility: "public" | "unlisted" };
const fieldsOf = (d: WorldDraftDetails): Fields => ({ title: d.title, description: d.description, visibility: d.visibility });
const same = (a: Fields, b: Fields) => JSON.stringify(a) === JSON.stringify(b);
const errors: Record<string, string> = {
  draft_conflict: "This draft changed in another window or through your agent. Your text is still here. Reload the latest draft before saving again.",
  draft_already_published: "This draft has already been published. Upload a new build to make another update.",
  invalid_video: "Choose an MP4 (H.264) or WebM video, up to 60 seconds and 100 MB.",
  invalid_media: "Couldn't read this file. Check its format and try again.",
  draft_incomplete: "Add a title, choose visibility, and wait for processing to finish. Description, cover and video are optional.",
  invalid_input: "Use a title of up to 100 characters and an optional description of up to 5,000 characters.",
};

export function WorldDraftPage() {
  const { gameId = "" } = useParams(); const navigate = useNavigate();
  const base = `/api/studio/games/${encodeURIComponent(gameId)}/draft`;
  const [draft, setDraft] = useState<WorldDraftDetails | null>(null);
  const [fields, setFields] = useState<Fields>({ title: "", description: "", visibility: "unlisted" });
  const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(""); const [saved, setSaved] = useState("All changes saved");
  const [testing, setTesting] = useState(false); const [testFailed, setTestFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (editing) titleInput.current?.focus(); }, [editing]);
  const draftRef = useRef(draft); const fieldsRef = useRef(fields); const running = useRef<Promise<unknown> | null>(null);
  const busyRef = useRef(false); const conflictRef = useRef(false); const alive = useRef(true);
  const videoInput = useRef<HTMLInputElement>(null); const coverInput = useRef<HTMLInputElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null); const viewport = useRef<HTMLDivElement>(null);
  draftRef.current = draft; fieldsRef.current = fields;
  function accept(d: WorldDraftDetails) { draftRef.current = d; setDraft(d); }
  const report = (e: unknown) => { if (!alive.current) return; const code = e instanceof ApiError ? e.code : ""; setError(errors[code] ?? "Couldn't save your changes. Your text is still here — try again."); if (code === "draft_conflict" || code === "draft_already_published") { conflictRef.current = true; setConflict(true); } };
  useEffect(() => {
    alive.current = true; let active = true; setLoading(true); setError("");
    api<WorldDraftDetails>(base).then(d => { if (active) { accept(d); fieldsRef.current = fieldsOf(d); setFields(fieldsOf(d)); setEditing(!d.title.trim()); } }).catch(() => { if (active) setError("Couldn't load this draft. It may belong to another account."); }).finally(() => { if (active) setLoading(false); });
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
    if (publish && !fieldsRef.current.title.trim()) { setEditing(true); setError("Add a title before publishing."); return; }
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
  const detailsValid = Boolean(fields.title.trim()) && fields.title.length <= 100 && fields.description.length <= 5000;
  const ready = buildReady && detailsValid && ["public", "unlisted"].includes(fields.visibility) && !draft.published;
  const locked = Boolean(busy) || draft.published;
  const updateFields = (next: Fields) => { fieldsRef.current = next; setFields(next); setSaved("Unsaved changes"); };
  async function finishEditing() {
    if (!detailsValid) { titleInput.current?.reportValidity(); setError("Add a title of 1–100 characters. Description is optional, up to 5,000 characters."); return; }
    if (await save()) setEditing(false);
  }
  return <div className="draft-page draft-review-page">
    <nav className="draft-breadcrumb"><Link to="/workspace?filter=drafts">Workspace</Link><span>/</span><span>Drafts</span></nav>
    <header className="draft-heading"><div><h1>{draft.isUpdate ? "Review your update" : "Review your creation"}</h1><span className="draft-badge">{draft.published ? "Published" : "Draft"}</span></div><span role="status">{busy || saved}</span></header>
    <div className="draft-delete-action"><DeleteGameButton gameId={gameId} title={draft.title || fields.title || "Untitled creation"} disabled={Boolean(busy)} onDeleted={() => navigate("/workspace", { replace: true })} /></div>
    {!draft.published && <PublishSteps step={2} onStepChange={() => {}} firstEditableStep={2} labels={["Upload", "Review & publish"]} />}
    {draft.isUpdate && !draft.published && <p className="draft-muted">Your published creation stays available while you prepare this update.</p>}
    {draft.published && <p className="draft-muted">This revision has been published. Upload a new draft to prepare another update.</p>}
    {error && <div className="draft-error" role="alert"><p>{error}</p>{conflict ? <div><button className="world-button" onClick={() => void reload(true)}>Reload latest · keep my text</button><button className="world-button" onClick={() => void reload(false)}>Use latest draft</button></div> : <button className="world-button" onClick={() => void save()}>Retry saving</button>}</div>}
    <div className="draft-review-columns">
      <div className="draft-review-world">
        <section className="draft-preview" aria-label="Uploaded creation">
          <div className="draft-panel-title"><strong>Uploaded creation</strong><span>{buildReady ? "✓ Ready to explore" : draft.buildStatus === "failed" ? "Build failed" : "Processing…"}</span></div>
          <div ref={viewport} className="draft-world-viewport">
            {testing && draft.previewUrl ? <CreationViewport key={draft.previewUrl} title="Test uploaded creation" src={draft.previewUrl} isolated={!!draft.previewIsolated} /> : draft.coverUrl ? <img src={draft.coverUrl} alt="Uploaded creation preview" /> : <GameCoverPlaceholder title={fields.title || "Your creation"} gameId={gameId} />}
            <div className="draft-world-controls"><button className="world-button" disabled={!buildReady} onClick={() => { setTesting(!testing); setTestFailed(false); }}>{testing ? "Close test" : "Test creation"}<Icon name="play" /></button><button className="world-icon-button" aria-label="Expand" disabled={!buildReady} onClick={() => { setTesting(true); void viewport.current?.requestFullscreen().catch(() => setTestFailed(true)); }}><Icon name="fullscreen" /></button></div>
          </div>
          <p className="draft-muted">Try your creation before sharing it.</p>
          {testFailed && <p className="draft-error">Fullscreen is unavailable. You can test the creation in this preview.</p>}
          {draft.buildError && <p className="draft-error" role="alert">{draft.buildError}</p>}
        </section>
        <section className="draft-media" aria-label="Optional cover and video">
          <fieldset disabled={locked || conflict}>
            <div className="draft-media-heading"><div><h2>Cover &amp; video <span className="draft-field-hint">Optional</span></h2><p>Add a cover image or video to showcase your creation.</p></div><div className="draft-media-actions"><button type="button" className="world-button" onClick={() => coverInput.current?.click()}><Icon name="image" />{draft.coverUrl ? "Replace cover" : "Add cover"}</button><button type="button" className="world-button" onClick={() => videoInput.current?.click()}><Icon name="video" />{draft.video ? "Replace video" : "Add video"}</button></div></div>
            <input ref={videoInput} className="draft-hidden" type="file" accept="video/mp4,video/webm" aria-label="Upload video preview" onChange={e => { void upload("video", e.target.files?.[0]); e.target.value = ""; }} />
            <input ref={coverInput} className="draft-hidden" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload cover image" onChange={e => { void upload("cover", e.target.files?.[0]); e.target.value = ""; }} />
            {(draft.video || draft.coverUrl) && <div className="draft-media-content">
              {draft.video && <div className="draft-video"><video ref={video} crossOrigin="anonymous" controls playsInline preload="metadata" src={draft.video.url} aria-label="Video preview" /><p>{draft.video.name} <span>{Math.round(draft.video.duration)}s</span></p><button type="button" className="draft-text-button" onClick={() => void chooseFrame()}>Use current frame as cover</button></div>}
              {draft.coverUrl && <div className="draft-cover-row"><div><img src={draft.coverUrl} alt="Creation cover" /></div><span>Cover image</span></div>}
            </div>}
          </fieldset>
        </section>
      </div>
      <section className="draft-form draft-review-details" aria-label="Creation details and visibility">
        <div className="draft-review-details-heading"><span>Title <span className="draft-field-hint">Required</span></span>{!editing && <button className="world-button" disabled={locked} onClick={() => setEditing(true)}><Icon name="edit" />Edit details</button>}</div>
        {editing ? <form onSubmit={e => { e.preventDefault(); void finishEditing(); }}>
          <fieldset disabled={locked}>
            <label className="sr-only" htmlFor="draft-title">Creation title</label><input id="draft-title" ref={titleInput} aria-label="Creation title" required maxLength={100} value={fields.title} onChange={e => updateFields({ ...fields, title: e.target.value })} placeholder="Give your creation a title" /><small className="world-publish-character-count">{fields.title.length} / 100</small>
            <label>Description <span className="draft-field-hint">Optional</span><textarea aria-label="Description" rows={5} maxLength={5000} value={fields.description} onChange={e => updateFields({ ...fields, description: e.target.value })} placeholder="Describe your creation and what visitors can do." /><small className="world-publish-character-count">{fields.description.length} / 5,000</small></label>
            <button className="world-button" type="submit" disabled={conflict}>Done</button>
          </fieldset>
        </form> : <div className="draft-review-copy"><h2>{fields.title || "Add a title"}</h2><h3>Description <span className="draft-field-hint">Optional</span></h3><p>{fields.description || "No description added."}</p></div>}
        <fieldset className="draft-review-visibility" disabled={locked}>
          <legend>Visibility <span className="draft-field-hint">Required</span></legend>
          {([["unlisted", "Anyone with the link", "On your profile and accessible by link. Hidden from Feed and Explore."], ["public", "Public", "Visible on your profile, in Feed and Explore."]] as const).map(([value, label, hint]) => <label key={value} className={fields.visibility === value ? "is-selected" : ""}><input type="radio" required name="draft-visibility" value={value} checked={fields.visibility === value} onChange={() => updateFields({ ...fields, visibility: value })} /><span><strong>{label}</strong><small>{hint}</small></span></label>)}
        </fieldset>
      </section>
    </div>
    <footer className="draft-footer"><span><Icon name="lock" />{draft.isUpdate ? "Draft update · Only you can see these changes" : "Saved as draft · Only you can see this"}</span><div><button className="world-button" disabled={Boolean(busy)} onClick={() => void finish(false)}>Save and close</button><button className="world-button primary-world" disabled={!ready || Boolean(busy) || conflict} onClick={() => void finish(true)}>{busy === "Publishing…" ? busy : draft.isUpdate ? "Publish update" : "Publish creation"}</button></div></footer>
  </div>;
}
