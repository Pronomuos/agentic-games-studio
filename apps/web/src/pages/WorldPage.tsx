import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { visibilityLabels } from "../lib/worlds";
import { Icon } from "../components/Icon";
import { WorldComments } from "../components/worlds/WorldComments";
import { WorldReactions } from "../components/worlds/WorldReactions";
import { useWorldEngagement } from "../state/world-engagement";
import { GameCoverPlaceholder } from "../components/GameCoverPlaceholder";
import type { GameDetail } from "../types";
import { useAuth } from "../state/auth";
import { recordWorldVisit } from "../state/recent-worlds";

export function WorldPage() {
  const { gameId = "" } = useParams();
  const [world, setWorld] = useState<GameDetail | null>(null);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState(false);
  const [about, setAbout] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const { profile, session } = useAuth();
  useEffect(() => {
    let active = true; setWorld(null); setStarted(false); setError(false); setAbout(false); setExpanded(false);
    api<GameDetail>(`/api/games/${encodeURIComponent(gameId)}`).then((value) => { if (active) setWorld(value); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [gameId, session?.user.id]);
  useEffect(() => {
    const update = () => setExpanded(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  async function fullscreen() { if (!document.fullscreenElement) await stage.current?.requestFullscreen().catch(() => {}); else await document.exitFullscreen().catch(() => {}); }
  if (error) return <div className="world-page world-empty"><Icon name="lock" /><h1>This world isn't available.</h1><p>It may be private, or the link may have changed.</p><Link className="world-button" to="/">Explore other worlds</Link></div>;
  if (!world) return <div className="world-page"><div className="world-entry-loading" aria-busy="true" aria-label="Loading world" /></div>;
  const begin = () => { setStarted(true); recordWorldVisit(profile?.userId ?? "guest", world.id); void api(`/api/games/${world.id}/plays`, { method: "POST", body: "{}" }).catch(() => {}); };
  const avatar = <span className="world-place-avatar">{world.creator.avatarUrl ? <img src={world.creator.avatarUrl} alt="" /> : world.creator.displayName.slice(0, 1)}</span>;
  return <div className="world-entry-page world-place-page">
    <header className="world-place-header">
      <Link className="world-place-identity" to={`/@${world.creator.handle}`}>{avatar}<span><small>{world.creator.displayName}</small><h1>{world.title}</h1></span></Link>
    </header>
    <div className={`world-entry-stage${started ? " is-started" : ""}`} ref={stage}>
      {started ? <>
        <iframe src={world.playUrl} title={world.title} sandbox={`allow-scripts allow-pointer-lock allow-forms${world.playIsolated ? " allow-same-origin" : ""}`} allow="autoplay; fullscreen; gamepad" allowFullScreen />
        <div className="world-stage-toolbar"><button type="button" onClick={() => setAbout(!about)} aria-expanded={about}><Icon name="info" />About this world</button></div>
      </> : <>
        {world.thumbnailUrl ? <img className="world-entry-art" src={world.thumbnailUrl} alt="" /> : <GameCoverPlaceholder className="world-entry-placeholder" title={world.title} gameId={world.id} />}
        <div className="world-entry-shade" />
        <div className="world-place-launch"><span>{world.experienceType || "Interactive world"}</span><button type="button" className="world-button primary-world" onClick={begin}>Explore world<Icon name="arrow" /></button><small>Runs in your browser. No download required.</small></div>
      </>}
      {about && <div className="world-about-panel"><button type="button" className="world-icon-button" aria-label="Close description" onClick={() => setAbout(false)}><Icon name="close" /></button><span className="world-eyebrow">{world.experienceType || "INTERACTIVE WORLD"}</span><h2>{world.title}</h2><p>{world.description}</p><Link to={`/@${world.creator.handle}`}>Made by {world.creator.displayName} <Icon name="arrow" /></Link></div>}
      <button type="button" className="world-expand-button" onClick={() => void fullscreen()} aria-label={expanded ? "Exit fullscreen" : "Expand world"}><Icon name={expanded ? "fullscreenExit" : "fullscreen"} /><span>{expanded ? "Exit fullscreen" : "Expand world"}</span></button>
    </div>
    {started && <a className="world-source-link" href={world.playUrl} target="_blank" rel="noopener noreferrer">Open in new tab<Icon name="external" /></a>}
    <WorldDiscussion key={world.id} world={world} />
  </div>;
}

function WorldDiscussion({ world }: { world: GameDetail }) {
  const engagement = useWorldEngagement(world);
  const audience = visibilityLabels[world.visibility];
  return <>
    <div className="world-detail-reactions"><WorldReactions world={world} /></div>
    <div className="world-place-description"><p>{world.description}</p><span className="world-audience"><Icon name={audience.icon} />{audience.label}</span></div>
    <WorldComments worldId={world.id} ownerId={world.creator.id} initialCount={engagement.commentCount} privateWorld={world.visibility === "private"} onCountChange={engagement.setCommentCount} />
  </>;
}
