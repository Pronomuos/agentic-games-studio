import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { GameCoverPlaceholder } from "../../components/GameCoverPlaceholder";
import { Icon } from "../../components/Icon";
import { WorkspaceNotes } from "../../components/worlds/WorkspaceNotes";
import { DeleteGameButton } from "../../components/worlds/DeleteGameButton";
import { api, timeAgo } from "../../lib/api";
import { copyLink, visibilityLabels, worldPath } from "../../lib/worlds";
import { hasWorldBuild, workspacePath, worldStatus, type WorkspaceWorld } from "../../lib/workspace";
import { useAuth } from "../../state/auth";

export function StudioPage() {
  const [worlds, setWorlds] = useState<WorkspaceWorld[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [params, setParams] = useSearchParams();
  const { profile } = useAuth();
  const filter = params.get("filter") ?? "all";
  useEffect(() => {
    let active = true; setLoading(true); setError(false);
    api<WorkspaceWorld[]>("/api/studio/games").then((rows) => { if (active) setWorlds(rows); }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);
  const visible = worlds.filter((world) => filter === "published" ? Boolean(world.publishedAt) : filter === "drafts" ? !world.publishedAt || world.hasDraft : true);
  return <div className="workspace-page">
    <div className="workspace-index-layout"><section className="workspace-index-main">
      <header className="workspace-heading"><div><h1>Workspace</h1><p>Manage your creations, drafts and analytics.</p></div>{profile && <Link className="workspace-accent-link" to={`/@${profile.handle}`}>View profile<Icon name="arrow" /></Link>}</header>
      <div className="workspace-filter-tabs" aria-label="Filter creations">{[["all", "All creations"], ["published", "Published"], ["drafts", "Drafts"]].map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setParams(id === "all" ? {} : { filter: id })}>{label}</button>)}</div>
      {loading ? <div className="workspace-loading" role="status">Loading your creations…</div> : error ? <div className="world-empty" role="alert"><h2>Couldn't load your creations.</h2><button type="button" className="world-button" onClick={() => setAttempt(attempt + 1)}>Try again</button></div> : visible.length ? <div className="workspace-world-list">
        <div className="workspace-list-labels" aria-hidden="true"><span>Creation</span><span>Visibility</span><span>Last updated</span><span /></div>
        {visible.map((world) => { const audience = visibilityLabels[world.visibility]; const state = worldStatus(world); return <article className="workspace-world-row" key={world.id}>
          <Link className="workspace-world-info" to={world.hasDraft ? `${workspacePath(world.id)}/draft` : workspacePath(world.id)}><div className="workspace-world-thumb">{world.thumbnailUrl ? <img src={world.thumbnailUrl} alt="" /> : world.publishedAt ? <GameCoverPlaceholder gameId={world.id} title={world.title} variant="landscape" /> : <span className="workspace-draft-art"><Icon name="cube" /></span>}</div><span className="workspace-world-copy"><strong>{world.title}</strong><span>{world.description || "No description added."}</span>{state !== "Published" && <small className={state === "Publish failed" ? "workspace-status-error" : ""}>{state}</small>}</span></Link>
          <span className={`workspace-visibility visibility-${world.visibility}`}><Icon name={audience.icon} />{audience.label}</span>
          <time className="workspace-world-date" dateTime={world.updatedAt ?? world.publishedAt ?? undefined}>{world.updatedAt || world.publishedAt ? timeAgo(world.updatedAt ?? world.publishedAt) : "Not published"}</time>
          <div className="workspace-row-actions"><DeleteGameButton compact gameId={world.id} title={world.title} onDeleted={() => setWorlds(current => current.filter(item => item.id !== world.id))} />{hasWorldBuild(world) && world.visibility !== "private" ? <button type="button" className="workspace-copy-link" onClick={() => void copyLink(worldPath(world))} aria-label={`Copy link to ${world.title}`}><Icon name="link" /><span>Copy link</span></button> : <Link className="workspace-accent-link" to={world.hasDraft ? `${workspacePath(world.id)}/draft` : workspacePath(world.id)}>Continue</Link>}<Link className="world-icon-button" to={world.hasDraft ? `${workspacePath(world.id)}/draft` : `${workspacePath(world.id)}?tab=details`} aria-label={`Edit ${world.title}`}><Icon name="edit" /></Link></div>
        </article>; })}
      </div> : <div className="world-empty"><Icon name="globe" /><h2>{worlds.length ? "No creations here yet." : "No creations yet."}</h2><p>{filter === "drafts" ? "Your unpublished creations will appear here." : "Upload a build or add a link to publish your first creation."}</p><Link className="world-button primary-world" to="/workspace/publish"><Icon name="plus" />Publish a creation</Link></div>}
    </section><aside className="workspace-index-aside">{!loading && !error && <WorkspaceNotes worlds={worlds} />}<div className="workspace-aside-note"><h2>Publish a creation</h2><p>Upload with your AI assistant, a ZIP archive or a link.</p><Link className="workspace-accent-link" to="/workspace/publish">Publish a creation<Icon name="arrow" /></Link></div></aside></div>
  </div>;
}
