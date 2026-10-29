import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, timeAgo } from "../lib/api";
import { worldPath } from "../lib/worlds";
import { useAuth } from "../state/auth";
import { useRecentWorlds } from "../state/recent-worlds";
import { useWorldEngagement } from "../state/world-engagement";
import { useWorldFeed } from "../state/world-feed";
import { Icon } from "../components/Icon";
import { WorldPreviewMedia } from "../components/worlds/WorldPreviewMedia";
import { GameCoverPlaceholder } from "../components/GameCoverPlaceholder";
import { WorldComments } from "../components/worlds/WorldComments";
import { WorldCommentPreview } from "../components/worlds/WorldCommentPreview";
import { WorldReactions } from "../components/worlds/WorldReactions";
import type { Game } from "../types";

function WorldFeedCard({ world }: { world: Game }) {
  const [fullDescription, setFullDescription] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const engagement = useWorldEngagement(world);
  const path = worldPath(world);
  const longDescription = world.description.length > 650;
  const excerpt = longDescription ? world.description.slice(0, 650).replace(/\s+\S*$/, "") + "…" : world.description;
  return <article className="world-post" aria-labelledby={`feed-world-${world.id}`}>
    <header className="world-post-header"><Link className="world-post-person" to={`/@${world.creator.handle}`}><span className="world-person-avatar">{world.creator.avatarUrl ? <img src={world.creator.avatarUrl} alt="" /> : world.creator.displayName.slice(0, 1)}</span><span><strong>{world.creator.displayName}</strong><small>@{world.creator.handle} · {timeAgo(world.publishedAt)}</small></span></Link><Link className="world-icon-button" aria-label={`Visit ${world.creator.displayName}'s profile`} to={`/@${world.creator.handle}`}><Icon name="arrow" /></Link></header>
    <div className="world-post-caption"><h2 id={`feed-world-${world.id}`}><Link to={path}>{world.title}</Link></h2><p>{fullDescription ? world.description : excerpt}</p>{longDescription && <button type="button" onClick={() => setFullDescription(!fullDescription)} aria-expanded={fullDescription}>{fullDescription ? "Show less" : "Read more"}</button>}</div>
    <div className="world-post-cover"><Link className="world-post-art-link" to={path} aria-label={`Open ${world.title}`}><WorldPreviewMedia world={world} /></Link><div className="world-post-cover-footer"><Link className="world-button primary-world" to={path}>Open<Icon name="arrow" /></Link></div></div>
    <WorldReactions world={world} onComments={() => setCommentsOpen(!commentsOpen)} commentsOpen={commentsOpen} commentCount={engagement.commentCount} />
    {commentsOpen ? <WorldComments compact worldId={world.id} ownerId={world.creator.id} initialCount={engagement.commentCount} conversationHref={path + "#comments"} onCountChange={engagement.setCommentCount} /> : <WorldCommentPreview world={world} />}
  </article>;
}

function RecentlyOpened() {
  const { profile, loading: authLoading } = useAuth();
  const visits = useRecentWorlds(profile?.userId ?? "guest");
  const [worlds, setWorlds] = useState<{ world: Game; openedAt: string }[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (authLoading) return;
    let active = true;
    setWorlds([]); setLoading(!!visits.length);
    Promise.allSettled(visits.slice(0, 8).map(async (visit) => ({ world: await api<Game>(`/api/games/${encodeURIComponent(visit.id)}`), openedAt: visit.openedAt }))).then((results) => {
      if (!active) return;
      setWorlds(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []).slice(0, 3));
      setLoading(false);
    });
    return () => { active = false; };
  }, [visits, authLoading, profile?.userId]);
  return <aside className="world-social-aside" aria-label="Recently opened creations"><section className="world-recent-panel"><h2>Recently opened</h2>
    {loading || authLoading ? <p className="world-recent-empty" role="status">Loading your creations…</p> : worlds.length ? worlds.map(({ world, openedAt }) => <Link className="world-aside-mini" key={world.id} to={worldPath(world)}><span className="world-recent-art">{world.thumbnailUrl ? <img src={world.thumbnailUrl} alt="" /> : <GameCoverPlaceholder title={world.title} gameId={world.id} />}</span><span><strong>{world.title}</strong><small>{world.creator.displayName}</small><small>Opened {timeAgo(openedAt)}</small></span></Link>) : <p className="world-recent-empty">Creations you open will appear here.</p>}
    <div className="world-recent-note"><p>Explore. Publish. Share.</p><small>Creations in your browser.</small></div>
  </section></aside>;
}

export function HomePage({ subscriptions = false }: { subscriptions?: boolean }) {
  const { worlds, loading, error, retry, hasMore, more, moreError, loadMore } = useWorldFeed(true, subscriptions ? "following" : "new");
  return <div className="world-social-page world-story-feed">
    <div className="world-social-feed"><h1>{subscriptions ? "Subscriptions" : "For you"}</h1>
      {subscriptions && <p className="world-subscriptions-description">New creations from creators you subscribe to.</p>}
      {loading ? <div className="world-social-skeleton" aria-busy="true" aria-label="Loading your feed"><div /><span /><div /></div> : error ? <div className="world-empty"><h2>Couldn't load your feed.</h2><button type="button" className="world-button" onClick={retry}>Try again</button></div> : worlds.length ? worlds.map((world) => <WorldFeedCard key={world.id} world={world} />) : <div className="world-empty"><Icon name="globe" /><h2>{subscriptions ? "No new creations in your subscriptions yet." : "No creations yet."}</h2><p>{subscriptions ? "Subscribe to creators to see their new creations here." : "New creations will appear here as people share them."}</p><Link to="/explore" className="world-button">Explore creations<Icon name="arrow" /></Link></div>}
      {moreError && <p className="world-form-error" role="alert">Couldn't load more creations. Your feed is still here.</p>}
      {!loading && !error && hasMore && <button type="button" className="world-button world-feed-more" disabled={more} onClick={() => void loadMore()}>{more ? "Loading…" : moreError ? "Try again" : "More creations"}</button>}
    </div>
    <RecentlyOpened />
  </div>;
}
