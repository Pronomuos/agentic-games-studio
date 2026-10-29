import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { PublishJourney } from "../../components/worlds/PublishJourney";
import { PublishSteps } from "../../components/worlds/PublishSteps";
import { GameCoverPlaceholder } from "../../components/GameCoverPlaceholder";
import { useAuth } from "../../state/auth";
import { api, ApiError } from "../../lib/api";
import type { WorkspaceWorld } from "../../lib/workspace";
import { copyLink } from "../../lib/worlds";
import { fileSize, inspectWorldArchive, MAX_BROWSER_ARCHIVE, publishInstructions } from "../../lib/publish-archive";
import { publishBrowserWorld, publishLinkedWorld, worldLink, type Publication } from "../../lib/browser-publish";

const kinds = { other: "Creation", places: "Place to explore", nature: "Garden & nature", objects: "Object or model", science: "Education", experiment: "Experiment", arcade: "Game" };
export function ConnectPage() {
  const [params] = useSearchParams();
  const code = params.get("user_code") ?? params.get("userCode") ?? params.get("code");
  const { session, profile, showAuth, loading: authLoading } = useAuth();
  const editingId = params.get("world") ?? "";
  const previewStep = import.meta.env.VITE_USE_MOCK_DATA === "true" && !editingId
    ? ({ upload: 1, details: 2, visibility: 3 }[params.get("preview") ?? ""] ?? 1)
    : 1;
  const previewDetails = previewStep > 1;
  const [loadingWorld, setLoadingWorld] = useState(!!editingId);
  const [existingCover, setExistingCover] = useState<string | null>(null);
  const [worldLoadError, setWorldLoadError] = useState(false);
  const [worldRetry, setWorldRetry] = useState(0);
  const [step, setStep] = useState(previewStep);
  const [method, setMethod] = useState<"agent" | "zip" | "link">(previewDetails ? "link" : "agent");
  const [url, setUrl] = useState(previewDetails ? "https://example.com/botanical-garden" : "");
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [archive, setArchive] = useState<File | null>(null);
  const [sha256, setSha256] = useState("");
  const [title, setTitle] = useState(previewDetails ? "Botanical Garden" : "");
  const [description, setDescription] = useState(previewDetails ? "A peaceful garden to explore at your own pace." : "");
  const [category, setCategory] = useState("other");
  const [visibility, setVisibility] = useState<"unlisted" | "public">("unlisted");
  const [cover, setCover] = useState<{ url: string; type: string } | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [copied, setCopied] = useState(false);
  const [ready, setReady] = useState<Publication | null>(null);
  const archiveInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);
  const selection = useRef(0);
  const coverSelection = useRef(0);
  const attempt = useRef<{ key: string; gameId?: string }>({ key: crypto.randomUUID() });
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; selection.current++; coverSelection.current++; controller.current?.abort(); }; }, []);
  useEffect(() => {
    const timeout = window.setTimeout(() => window.scrollTo(0, 0), 50);
    return () => window.clearTimeout(timeout);
  }, [step]);
  useEffect(() => {
    if (!editingId || !session) { setLoadingWorld(false); return; }
    let active = true;
    setLoadingWorld(true); setWorldLoadError(false);
    api<WorkspaceWorld>(`/api/studio/games/${encodeURIComponent(editingId)}`).then((world) => {
      if (!active) return;
      setTitle(world.title); setDescription(world.description); setCategory(world.category);
      setVisibility(world.visibility === "public" ? "public" : "unlisted"); setExistingCover(world.thumbnailUrl);
      attempt.current = { key: crypto.randomUUID(), gameId: world.id };
    }).catch(() => { if (active) setWorldLoadError(true); }).finally(() => { if (active) setLoadingWorld(false); });
    return () => { active = false; };
  }, [editingId, session?.user.id, worldRetry]);
  function changed() { attempt.current.key = crypto.randomUUID(); setError(""); setCopied(false); }
  async function chooseArchive(file?: File) {
    const current = ++selection.current; setError("");
    if (!file) return;
    if (!/\.zip$/i.test(file.name) || !file.size || file.size > MAX_BROWSER_ARCHIVE) { setError("Choose a ZIP archive up to 250 MB. For larger builds, use your AI assistant."); return; }
    setChecking(true);
    try {
      const bytes = await file.arrayBuffer();
      inspectWorldArchive(bytes);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      if (!alive.current || current !== selection.current) return;
      setArchive(file); setSha256(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
      changed(); setMethod("zip"); setStep(2);
    } catch (cause) { if (alive.current && current === selection.current) setError(cause instanceof Error ? cause.message : "Couldn't read this archive. Choose it again."); }
    finally { if (alive.current && current === selection.current) setChecking(false); }
  }
  async function chooseCover(file?: File) {
    if (!file) return;
    const current = ++coverSelection.current; setError("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) { setError("Choose a PNG, JPEG, or WebP image up to 5 MB."); return; }
    setCoverBusy(true);
    try {
      const bitmap = await createImageBitmap(file); bitmap.close();
      const url = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Couldn't read that image. Please try another.")); reader.readAsDataURL(file); });
      if (alive.current && current === coverSelection.current) { setCover({ url, type: file.type }); changed(); }
    } catch { if (alive.current && current === coverSelection.current) setError("Couldn't read that image. Please try another."); }
    finally { if (alive.current && current === coverSelection.current) setCoverBusy(false); }
  }
  async function copyInstructions() {
    try { await navigator.clipboard.writeText(publishInstructions(step >= 2 || editingId ? { title, description, category, visibility, gameId: attempt.current.gameId } : undefined)); setCopied(true); setError(""); }
    catch { setInstructionsOpen(true); setError("Couldn't copy the instructions. Open them below and copy manually."); }
  }
  function continueLink(event: FormEvent) {
    event.preventDefault();
    const link = worldLink(url);
    if (!link) { setError("Enter a valid HTTPS link to your creation."); return; }
    setUrl(link);
    changed(); setMethod("link"); setStep(2);
  }
  function continueDetails(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || title.length > 100 || description.length > 5000 || busy || checking || coverBusy) return;
    setError(""); setStep(3);
  }
  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!session) return showAuth();
    if ((method === "link" ? !worldLink(url) : !archive || !sha256) || !title.trim() || title.length > 100 || description.length > 5000 || busy || checking || coverBusy) return;
    setBusy(true); setError("");
    const abort = new AbortController(); controller.current = abort;
    try {
      const metadata = { title: title.trim(), description: description.trim(), category, visibility, ...(cover ? { thumbnailBase64: cover.url, thumbnailContentType: cover.type } : {}) };
      const common = { requestKey: attempt.current.key, gameId: attempt.current.gameId, signal: abort.signal, metadata };
      const result = method === "link" ? await publishLinkedWorld({ ...common, url }) : await publishBrowserWorld({ ...common, archive: archive!, sha256,
        progress: (value) => { if (alive.current) setProgress(value); }, started: (id) => { attempt.current.gameId = id; } });
      if (alive.current) { setReady(result); setStep(3); }
    } catch (cause) {
      if (alive.current && !abort.signal.aborted) setError(cause instanceof ApiError ? cause.status === 401 || cause.status === 403 ? "Sign in again to publish your creation. Your details are still here." : "Couldn't publish your creation. Your details are safe — try again." : cause instanceof Error ? cause.message : "Couldn't publish your creation. Please try again.");
    } finally { if (alive.current) { setBusy(false); setProgress(""); } }
  }
  if (code) return <Navigate to={`/device?user_code=${encodeURIComponent(code)}`} replace />;
  if (editingId && (authLoading || loadingWorld)) return <div className="world-page world-empty" role="status"><p>Loading your creation…</p></div>;
  if (editingId && !session) return <div className="world-page world-empty"><h1>Sign in to update your creation.</h1><button type="button" className="world-button primary-world" onClick={() => showAuth()}>Sign in</button></div>;
  if (worldLoadError) return <div className="world-page world-empty"><h1>Couldn't load this creation.</h1><button type="button" className="world-button" onClick={() => setWorldRetry(worldRetry + 1)}>Try again</button></div>;
  const art = cover || existingCover ? <img src={cover?.url ?? existingCover!} alt="" /> : <GameCoverPlaceholder title={title || "Your creation"} />;
  const instructions = publishInstructions(step >= 2 || editingId ? { title, description, category, visibility, gameId: attempt.current.gameId } : undefined);
  const avatar = profile?.avatarUrl ?? session?.user.image;
  return <div className="world-publish-page">
    <header className="world-publish-heading"><h1>{ready ? editingId ? "Your update is live." : "Your creation is live." : editingId ? "Publish an update" : "Publish a creation"}</h1><p>{ready ? "Open your creation or copy the link to share it." : "Upload your build, add details and choose who can access it."}</p></header>
    {!ready && <PublishSteps step={step} onStepChange={setStep} disabled={busy || checking || coverBusy} />}
    {ready ? <section className="world-publish-success"><div className="world-publish-success-cover">{art}</div><h2>{title}</h2><p><Icon name={visibility === "public" ? "globe" : "link"} />{visibility === "public" ? "Public · also appears in Explore" : "Anyone with the link"}</p><div className="world-publish-success-link">{new URL(ready.publicUrl!, window.location.origin).href}</div><div className="world-publish-success-actions"><button type="button" className="world-button primary-world" onClick={() => void copyLink(ready.publicUrl!)}><Icon name="share" />Copy creation link</button><Link className="world-button" to={new URL(ready.publicUrl!, window.location.origin).pathname}>Open<Icon name="arrow" /></Link><Link className="world-button" to={`/workspace/worlds/${encodeURIComponent(ready.gameId)}`}>View in Workspace</Link></div><small>Your creation gets one link. Updates keep that same link.</small></section> :
    <div className={`world-publish-layout${step === 1 ? " is-method-selection" : ""}`}>
    <section className="world-publish-form" aria-label={step === 1 ? "Publishing methods" : step === 2 ? "Creation details" : "Creation visibility"}>
      <input ref={archiveInput} type="file" accept=".zip,application/zip" className="world-file-input" aria-label="Choose ZIP archive" onChange={(event) => { void chooseArchive(event.target.files?.[0]); event.target.value = ""; }} disabled={busy || checking} />
      <input ref={coverInput} type="file" accept="image/png,image/jpeg,image/webp" className="world-file-input" aria-label="Choose cover image" onChange={(event) => { void chooseCover(event.target.files?.[0]); event.target.value = ""; }} disabled={busy || coverBusy} />
      {step === 1 ? <>
        <section className="world-publish-agent-hero" aria-labelledby="publish-agent-title">
          <div className="world-publish-agent-copy">
            <span className="world-publish-recommended"><Icon name="spark" />Recommended</span>
            <h2 id="publish-agent-title">Use your AI assistant</h2><p>Ask your AI assistant to upload your creation using the Flumen Publish CLI. Review the draft before publishing.</p>
            <button type="button" className="world-button primary-world" onClick={() => void copyInstructions()}><Icon name={copied ? "check" : "copy"} />{copied ? "Instructions copied" : "Copy instructions for AI"}</button>
            <button type="button" className="world-publish-view-instructions" aria-expanded={instructionsOpen} aria-controls="publish-full-instructions" onClick={() => setInstructionsOpen(!instructionsOpen)}>View instructions<Icon name="arrow" /></button>
          </div>
          <PublishJourney />
          {instructionsOpen && <textarea id="publish-full-instructions" readOnly className="world-publish-manual" aria-label="Publish instructions" rows={9} value={instructions} />}
        </section>
        <div className="world-publish-alternatives">
          <section className="world-publish-source-card" aria-labelledby="publish-zip-title" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (busy || checking) return; const file = event.dataTransfer.files[0]; if (session) void chooseArchive(file); else showAuth(() => void chooseArchive(file)); }}>
            <header><span><Icon name="file" /></span><h2 id="publish-zip-title">Upload a ZIP</h2></header>
            <p>Choose a ZIP archive with index.html at its root.</p>
            <button type="button" className="world-button" disabled={checking} onClick={() => session ? archiveInput.current?.click() : showAuth(() => archiveInput.current?.click())}><Icon name="upload" />{checking ? "Checking your archive…" : session ? "Choose ZIP file" : "Sign in to upload"}</button>
            <details className="world-publish-help"><summary>What should I upload?</summary><p>A browser-ready ZIP with index.html at its top level. Up to 250 MB. If your project needs building first, ask your AI assistant to help.</p></details>
          </section>
          <form className="world-publish-source-card" onSubmit={continueLink} aria-labelledby="publish-link-title">
            <header><span><Icon name="link" /></span><h2 id="publish-link-title">Paste a link</h2></header>
            <p>Already online? Add the link to your creation.</p>
            <div className="world-publish-link-input"><input aria-label="Creation link" type="url" required value={url} onChange={(event) => { setUrl(event.target.value); changed(); }} placeholder="https://your-world.vercel.app" /><button className="world-button" type="submit" disabled={checking}>Continue</button></div>
            <small>Your creation stays hosted at this address.</small>
          </form>
        </div>
        <p className="world-publish-next-note"><Icon name="info" />You can add a title, cover and sharing settings in the next steps.</p>
      </> : <form onSubmit={step === 2 ? continueDetails : publish}>
        <fieldset disabled={busy || checking || coverBusy}>
          {step === 2 ? <>
            <div className="world-publish-source"><Icon name={method === "link" ? "link" : "file"} /><span><strong>{method === "link" ? url : archive?.name}</strong><small>{method === "link" ? "Hosted at this address" : `Ready to publish · ${archive && fileSize(archive.size)}`}</small></span><button type="button" onClick={() => method === "link" ? setStep(1) : archiveInput.current?.click()}>Change</button></div>
            <p className="world-publish-ai-link">Publishing with an AI assistant? <button type="button" onClick={() => void copyInstructions()}>{copied ? "Copied" : "Copy instructions"}<Icon name="arrow" /></button></p>
            <label>Title (required)<input required maxLength={100} value={title} onChange={(event) => { setTitle(event.target.value); changed(); }} placeholder="A title for your creation" /><small className="world-publish-character-count">{title.length} / 100</small></label>
            <label>Description <span>(optional)</span><textarea rows={4} maxLength={5000} value={description} onChange={(event) => { setDescription(event.target.value); changed(); }} placeholder="Describe your creation and what visitors can do." /><small className="world-publish-character-count">{description.length} / 5,000</small></label>
            <label>Kind of creation <span>(optional)</span><select value={category} onChange={(event) => { setCategory(event.target.value); changed(); }}>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <div className="world-publish-cover-field"><span>Cover <small>(optional)</small></span><div><div className="world-publish-cover-small">{art}</div><div><button type="button" className="world-button" onClick={() => coverInput.current?.click()}><Icon name="image" />{coverBusy ? "Reading image…" : "Choose image"}</button><p>You can add one later.</p>{cover && <button type="button" className="world-text-button" onClick={() => { coverSelection.current++; setCover(null); changed(); }}>Remove cover</button>}</div></div></div>
          </> : <>
            <div className="world-publish-visibility-heading"><h2>Choose who can access your creation</h2><p>You can change this later in Workspace.</p></div>
            <fieldset className="world-publish-visibility"><legend className="sr-only">Who can open it?</legend>{([["unlisted", "Anyone with the link", "Appears on your profile · Hidden from Feed and Explore"], ["public", "Public", "Appears on your profile, in Feed and Explore"]] as const).map(([value, label, hint]) => <label key={value} className={visibility === value ? "is-selected" : ""}><input type="radio" name="visibility" value={value} checked={visibility === value} onChange={() => { setVisibility(value); changed(); }} /><span className="world-publish-visibility-icon"><Icon name={value === "public" ? "globe" : "link"} /></span><span><strong>{label}</strong><small>{hint}</small></span></label>)}</fieldset>
          </>}
        </fieldset>
        <div className="world-publish-actions"><button type="button" className="world-button" disabled={busy} onClick={() => setStep(step === 2 ? 1 : 2)}>Back</button><button type="submit" className="world-button primary-world" disabled={busy || checking || coverBusy || !title.trim() || title.length > 100 || description.length > 5000}>{step === 2 ? "Next: Visibility" : busy ? "Publishing…" : editingId ? "Publish update" : "Publish creation"}</button></div>
      </form>}
      {progress && <p className="world-publish-progress" role="status">{progress}</p>}
      {error && <div className="world-publish-error" role="alert"><p>{error}</p>{attempt.current.gameId && <Link to={`/workspace/worlds/${encodeURIComponent(attempt.current.gameId)}`}>Check in Workspace<Icon name="arrow" /></Link>}</div>}
      {error && error.includes("copy") && step !== 1 && <textarea readOnly className="world-publish-manual" aria-label="Publish instructions" rows={9} value={instructions} />}
    </section>
    {step !== 1 && <aside className="world-publish-preview"><section><h2>How it will appear</h2><div className="world-publish-preview-art">{art}</div><h3>{title.trim() || "Your creation"}</h3><p>{description.trim() || "Your creation description will appear here."}</p><footer><span className="world-publish-preview-person"><span className="world-avatar">{avatar ? <img src={avatar} alt="" /> : session?.user.name.slice(0, 1) ?? <Icon name="users" />}</span>{profile?.displayName ?? session?.user.name ?? "You"}</span><span><Icon name={visibility === "public" ? "globe" : "link"} />{visibility === "public" ? "Public" : "Anyone with the link"}</span></footer></section><p><Icon name="info" />Your creation gets one link. Updates keep that same link.</p></aside>}</div>}
  </div>;
}
