import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError, timeAgo } from "../../lib/api";
import { copyLink, visibilityLabels, worldPath } from "../../lib/worlds";
import { duration, hasWorldBuild, metricWindow, worldStatus, type WorkspaceDetail } from "../../lib/workspace";
import { useAuth } from "../../state/auth";
import { Icon } from "../../components/Icon";
import { GameCoverPlaceholder } from "../../components/GameCoverPlaceholder";
import { WorldComments } from "../../components/worlds/WorldComments";
import { WorkspaceNotes } from "../../components/worlds/WorkspaceNotes";
import { WorkspaceChart } from "../../components/worlds/WorkspaceChart";
import { ServerPanel } from "./ServerPanel";
import { PublishWorldDialog } from "../../components/worlds/PublishWorldDialog";

export function StudioGamePage() {
  const { gameId = "" } = useParams();
  const [world, setWorld] = useState<WorkspaceDetail | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true; setWorld(null); setError(false);
    api<WorkspaceDetail>(`/api/studio/games/${encodeURIComponent(gameId)}`).then((value) => { if (active) setWorld(value); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [gameId, attempt]);
  if (error) return <div className="workspace-page world-empty" role="alert"><Icon name="lock" /><h1>This creation isn't available in your Workspace.</h1><p>Check that you're signed in to the account that owns it.</p><button type="button" className="world-button" onClick={() => setAttempt(attempt + 1)}>Try again</button><Link className="world-text-button" to="/workspace">Back to Workspace</Link></div>;
  if (!world) return <div className="workspace-page workspace-loading" role="status">Opening your creation…</div>;
  return <WorldEditor key={world.id} initial={world} />;
}

function WorldEditor({ initial }: { initial: WorkspaceDetail }) {
  const [world, setWorld] = useState(initial);
  const [draft, setDraft] = useState({ title: initial.title, description: initial.description, visibility: initial.visibility });
  const [params, setParams] = useSearchParams();
  const tab = ["details", "comments"].includes(params.get("tab") ?? "") ? params.get("tab")! : "overview";
  const [days, setDays] = useState(30);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const mounted = useRef(true);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const { profile, session } = useAuth();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (deleteOpen) deleteDialog.current?.showModal(); else deleteDialog.current?.close(); }, [deleteOpen]);
  const audience = visibilityLabels[world.visibility];
  const dirty = draft.title !== world.title || draft.description !== world.description || draft.visibility !== world.visibility;
  const rows = metricWindow(world.metrics ?? [], days);
  const visits = rows.reduce((total, row) => total + row.plays, 0);
  const sample = world.audience?.preview ? world.audience.periods[days] : undefined;
  const open = hasWorldBuild(world);
  const previewArt = (url: string | null) => url ? <img src={url} alt="" /> : <GameCoverPlaceholder gameId={world.id} title={world.title} variant="landscape" />;
  const setTab = (next: string) => setParams(next === "overview" ? {} : { tab: next });
  async function save(event: FormEvent) {
    event.preventDefault(); if (saving || !dirty || !draft.title.trim()) return;
    setSaving(true); setSaveError(""); setSaveMessage("");
    try {
      const updated = await api<Partial<WorkspaceDetail>>(`/api/studio/games/${world.id}`, { method: "PATCH", body: JSON.stringify({ title: draft.title.trim(), description: draft.description.trim(), visibility: draft.visibility }) });
      if (!mounted.current) return;
      const next = { ...world, ...updated }; setWorld(next); setDraft({ title: next.title, description: next.description, visibility: next.visibility }); setSaveMessage("Details saved.");
    } catch (cause) { if (mounted.current) setSaveError(cause instanceof ApiError && cause.code === "game_not_ready" ? "Publish a build before making this creation available to others." : "Couldn't save your changes. Your text is safe — try again."); }
    finally { if (mounted.current) setSaving(false); }
  }
  async function remove() {
    if (deleting) return; setDeleting(true); setDeleteError("");
    try { await api(`/api/studio/games/${world.id}`, { method: "DELETE" }); if (mounted.current) navigate("/workspace", { replace: true }); }
    catch { if (mounted.current) { setDeleteError("Couldn't delete this creation. Try again."); setDeleting(false); } }
  }
  return <div className="workspace-page workspace-detail-page">
    <nav className="workspace-breadcrumb" aria-label="Breadcrumb"><Link to="/workspace"><Icon name="back" />Workspace</Link><span>/</span><span>{world.title}</span></nav>
    <header className="workspace-detail-header"><div className="workspace-detail-thumb">{previewArt(world.thumbnailUrl)}</div><div className="workspace-detail-title"><h1>{world.title}</h1><p>{world.description.split(/(?<=[.!?])\s/)[0] || "No description added."}</p><div className="workspace-detail-badges"><span className={`workspace-state ${worldStatus(world) === "Publish failed" ? "is-failed" : ""}`}><i />{worldStatus(world)}</span><span className={`workspace-visibility visibility-${world.visibility}`}><Icon name={audience.icon} />{audience.label}</span>{world.updatedAt && <small>Updated {timeAgo(world.updatedAt)}</small>}</div></div><div className="workspace-detail-actions">{world.hasDraft && <Link className="world-button primary-world" to={`/workspace/worlds/${world.id}/draft`}>Continue draft<Icon name="arrow" /></Link>}{open && <Link className="world-button" to={worldPath(world)}><Icon name="external" />Open</Link>}{open && world.visibility !== "private" && <button type="button" className="world-button" onClick={() => void copyLink(worldPath(world))}><Icon name="link" />Copy link</button>}{!world.hasDraft && <button type="button" className="world-button primary-world" onClick={() => setPublishing(true)}><Icon name="plus" />{world.publishedAt ? "Publish update" : "Publish creation"}</button>}</div></header>
    <div className="workspace-detail-tabbar"><div className="workspace-detail-tabs" role="tablist" aria-label="Creation management">{[["overview", "Overview"], ["details", "Details"], ["comments", "Comments"]].map(([id, label]) => <button type="button" key={id} id={`workspace-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls={`workspace-panel-${id}`} onClick={() => setTab(id)}>{label}</button>)}</div>{tab === "overview" && <label className="workspace-period"><Icon name="studio" /><select aria-label="Analytics period" value={days} onChange={(event) => setDays(Number(event.target.value))}><option value="30">Last 30 days</option><option value="7">Last 7 days</option></select></label>}</div>
    <section role="tabpanel" id="workspace-panel-overview" aria-labelledby="workspace-tab-overview" hidden={tab !== "overview"}>
      <div className="workspace-metrics" aria-label="Creation metrics"><Metric label="Visits" value={visits.toLocaleString("en")} note="Opened the creation" /><Metric label="People" value={sample ? sample.people.toLocaleString("en") : "—"} note={sample ? "Estimated unique visitors" : "Not collected yet"} /><Metric label="Time exploring" value={sample ? duration(sample.activeSeconds) : "—"} note={sample ? "Average active visit" : "Not collected yet"} /><Metric label="Returned" value={sample ? `${sample.returnedPercent}%` : "—"} note={sample ? "Visited on another day" : "Not collected yet"} /></div>
      <div className="workspace-overview-layout"><section className="workspace-panel workspace-activity"><div className="workspace-panel-heading"><h2>Visits over time</h2><span>{days} days</span></div><span className="workspace-chart-label">Visits</span><WorkspaceChart rows={rows} />{!visits && <p className="workspace-muted">{world.publishedAt ? "No visits recorded during this period." : "Your first visits will appear once this creation is published."}</p>}</section><aside className="workspace-overview-aside"><WorkspaceNotes worlds={[world]} onDiscuss={() => setTab("comments")} /><section className="workspace-panel workspace-about"><div className="workspace-panel-heading"><h2>About this creation</h2><button type="button" onClick={() => setTab("details")}><Icon name="edit" />Edit details</button></div><p>{world.description || "Add a description of your creation."}</p></section></aside></div>
      <p className="workspace-data-note"><Icon name="info" />{world.audience?.preview ? "Preview data · Metrics are illustrative and reset with the mock preview." : "Visits count creation launches. People, active time and return visits are not collected yet."}</p>
    </section>
    <section role="tabpanel" id="workspace-panel-details" aria-labelledby="workspace-tab-details" hidden={tab !== "details"}>
      <div className="workspace-editor-layout"><form className="workspace-editor-form" onSubmit={(event) => void save(event)}>
        <label>Name<input required maxLength={100} value={draft.title} disabled={saving} onChange={(event) => { setDraft({ ...draft, title: event.target.value }); setSaveMessage(""); }} /></label>
        <label>Description<textarea rows={7} maxLength={10000} value={draft.description} disabled={saving} onChange={(event) => { setDraft({ ...draft, description: event.target.value }); setSaveMessage(""); }} /><small>Tell people what you've made, and what they can do inside.</small></label>
        <div className="workspace-cover-field"><span>Cover</span><div>{previewArt(world.thumbnailUrl)}</div><p>To change the cover, include a new image with your next publish.</p><button type="button" className="world-text-button" onClick={() => setPublishing(true)}><Icon name="upload" />Update build or cover</button></div>
        <label>Who can open it?<select value={draft.visibility} disabled={saving} onChange={(event) => { setDraft({ ...draft, visibility: event.target.value as typeof draft.visibility }); setSaveMessage(""); }}><option value="public" disabled={!open}>Public</option><option value="unlisted" disabled={!open}>Anyone with the link</option><option value="private">Only me</option></select><small>{draft.visibility === "public" ? "People can discover this creation in Explore and on your profile." : draft.visibility === "unlisted" ? "Visible on your profile and accessible by link. Hidden from Feed and Explore." : "This creation is private. Only you can open it."}</small></label>
        {saveError && <p className="workspace-error" role="alert">{saveError}</p>}<div className="workspace-editor-save"><span role="status">{saveMessage || (dirty ? "You have unsaved changes" : "Your details are up to date")}</span><button type="submit" className="world-button primary-world" disabled={saving || !dirty || !draft.title.trim()}>{saving ? "Saving…" : "Save changes"}</button></div>
      </form><aside className="workspace-editor-preview"><section className="workspace-panel"><h2>How your creation will appear</h2><div className="workspace-preview-art">{previewArt(world.thumbnailUrl)}</div><small>{world.experienceType || "Creation"}</small><h3>{draft.title || "Your creation's name"}</h3><p>{draft.description || "Your creation description will appear here."}</p>{open && <Link className="world-button" to={worldPath(world)}>Open<Icon name="arrow" /></Link>}</section>{open && world.visibility !== "private" && <section className="workspace-panel workspace-world-link"><h2>Your creation link</h2><span>{window.location.host}{worldPath(world)}</span><button type="button" className="world-button" onClick={() => void copyLink(worldPath(world))}><Icon name="link" />Copy link</button></section>}</aside></div>
      <ServerPanel gameId={world.id} />
      <section className="workspace-delete-section"><div><h2>Delete creation</h2><p>Permanently remove this creation and its comments.</p></div><button type="button" className="world-button workspace-delete-trigger" onClick={() => setDeleteOpen(true)}>Delete creation</button></section>
    </section>
    <section role="tabpanel" id="workspace-panel-comments" aria-labelledby="workspace-tab-comments" hidden={tab !== "comments"}>{tab === "comments" && <WorldComments key={world.id + world.visibility} worldId={world.id} ownerId={profile?.userId ?? session?.user.id ?? ""} initialCount={world.commentCount ?? 0} privateWorld={world.visibility === "private" || !world.publishedAt} />}</section>
    {publishing && <PublishWorldDialog world={world} onClose={() => setPublishing(false)} />}
    <dialog className="world-dialog" ref={deleteDialog} aria-labelledby="workspace-delete-title" onCancel={(event) => { if (deleting) event.preventDefault(); else setDeleteOpen(false); }}><div className="world-dialog-heading"><h2 id="workspace-delete-title">Delete this creation forever?</h2><button type="button" className="world-icon-button" onClick={() => setDeleteOpen(false)} disabled={deleting} aria-label="Close delete dialog"><Icon name="close" /></button></div><p><strong>{world.title}</strong> and its comments will be permanently deleted. This can't be undone.</p>{deleteError && <p role="alert" className="workspace-error">{deleteError}</p>}<div className="world-dialog-actions"><button type="button" className="world-button" disabled={deleting} onClick={() => setDeleteOpen(false)}>Cancel</button><button type="button" className="world-button workspace-delete-confirm" disabled={deleting} onClick={() => void remove()}>{deleting ? "Deleting…" : "Delete forever"}</button></div></dialog>
  </div>;
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="workspace-metric"><span>{label}</span><strong>{value}</strong><small>{note}</small></div>;
}
