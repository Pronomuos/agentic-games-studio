import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { WorldGrid, WorldGridSkeleton } from "../components/worlds/WorldCard";
import { EditProfileDialog } from "../components/worlds/EditProfileDialog";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { copyLink } from "../lib/worlds";
import { useAuth } from "../state/auth";
import { SubscribeButton } from "../components/worlds/SubscribeButton";
import { useCreatorSubscription } from "../state/creator-subscriptions";
import { formatCount } from "../lib/worlds";
import type { Creator, Game, Profile } from "../types";

export function ProfilePage() {
  const { handle: rawHandle = "" } = useParams();
  const handle = rawHandle.replace(/^@/, "");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState("worlds");
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const { profile: viewer, loading: authLoading, refresh } = useAuth();
  useEffect(() => {
    let active = true;
    setProfile(null); setError(false); setTab("worlds"); setCollectionId(null);
    if (authLoading) return;
    async function load() {
      try {
        const value = await api<Profile>(`/api/creators/${encodeURIComponent(handle)}`);
        if (value.userId === viewer?.userId) {
          const owned = await api<Game[]>("/api/studio/games");
          value.games = owned.filter((world) => world.publishedAt).map((world) => ({ ...world, creator: { id: value.userId, handle: value.handle, displayName: value.displayName, avatarUrl: value.avatarUrl } })).sort((a, b) => Number(b.id.startsWith("world-")) - Number(a.id.startsWith("world-")));
        }
        if (active) setProfile(value);
      } catch { if (active) setError(true); }
    }
    void load();
    return () => { active = false; };
  }, [handle, viewer?.userId, authLoading]);
  const ownProfile = !!profile && profile.userId === viewer?.userId;
  if (error) return <div className="world-page world-empty"><Icon name="compass" /><h1>Profile not found.</h1><p>We couldn't find this profile. Check the link and try again.</p><Link className="world-button" to="/">Back home</Link></div>;
  if (!profile) return <div className="world-profile"><div className="world-profile-loading" /><WorldGridSkeleton /></div>;
  const collections = profile.collections ?? [];
  const collection = collections.find((item) => item.id === collectionId);
  const worlds = collection ? profile.games.filter((world) => collection.worldIds.includes(world.id)) : profile.games;
  const cover = profile.coverUrl;
  return (
    <div className="world-profile">
      <div className={`world-profile-cover${cover ? " has-image" : ""}`} style={cover ? { backgroundImage: `url("${cover}")` } : undefined}></div>
      <header className="world-profile-header">
        <div className="world-profile-avatar" aria-hidden="true">{profile.avatarUrl ? <img src={profile.avatarUrl} alt="" /> : <span>{profile.displayName.slice(0, 1)}</span>}</div>
        <div className="world-profile-identity">
          <h1>{profile.displayName}<span>@{profile.handle}</span></h1>
          {profile.bio && <p>{profile.bio}</p>}
          <SubscriberCount creator={{ ...profile, id: profile.userId }} fallback={profile.followerCount} />
          <button className="world-profile-link" type="button" onClick={() => void copyLink(`/@${profile.handle}`)}><Icon name="link" />{window.location.host}/@{profile.handle}<Icon name="share" /></button>
        </div>
        <div className="world-profile-actions">
          <button type="button" className="world-button" onClick={() => void copyLink(`/@${profile.handle}`)}><Icon name="share" />Share profile</button>
          {ownProfile ? <button type="button" className="world-button" onClick={() => setEditing(true)}><Icon name="edit" />Edit profile</button> : <SubscribeButton creator={{ ...profile, id: profile.userId }} />}
        </div>
      </header>
      <div className="world-profile-tabs" role="tablist" aria-label="Profile content">
        <button type="button" id="profile-worlds-tab" role="tab" aria-controls="profile-content" aria-selected={tab === "worlds"} onClick={() => { setTab("worlds"); setCollectionId(null); }}><Icon name="globe" />Creations<span>{profile.games.length}</span></button>
        <button type="button" id="profile-collections-tab" role="tab" aria-controls="profile-content" aria-selected={tab === "collections"} onClick={() => { setTab("collections"); setCollectionId(null); }}><Icon name="folder" />Collections<span>{collections.length}</span></button>
      </div>
      <section id="profile-content" role="tabpanel" aria-labelledby={`profile-${tab}-tab`} className="world-profile-content">
        {tab === "worlds" || collection ? <>
          <div className="world-section-heading"><div>{collection && <button type="button" className="world-text-button" onClick={() => setCollectionId(null)}><Icon name="back" />All collections</button>}<h2>{collection?.title ?? (ownProfile ? "My creations" : `${profile.displayName.split(" ")[0]}'s creations`)}</h2><p>{collection?.description ?? "Published creations."}</p></div><span className="world-section-note"><Icon name="info" />A closer look on hover</span></div>
          {worlds.length ? <WorldGrid worlds={worlds} /> : <div className="world-empty"><Icon name="globe" /><h2>No creations published yet.</h2><p>{ownProfile ? "Publish a creation to add it to your profile." : "This creator hasn't published any creations yet."}</p>{ownProfile && <Link className="world-button primary-world" to="/studio/publish"><Icon name="plus" />Add your first creation</Link>}</div>}
        </> : <>
          <div className="world-section-heading"><div><h2>Collections</h2><p>Creations grouped into collections.</p></div></div>
          <div className="world-collections">{collections.map((item) => { const covers = profile.games.filter((world) => item.worldIds.includes(world.id)); return <button type="button" className="world-collection" key={item.id} onClick={() => setCollectionId(item.id)}><span className="world-collection-art">{covers.slice(0, 3).map((world) => <img key={world.id} src={world.thumbnailUrl ?? ""} alt="" />)}</span><span className="world-collection-title">{item.title}<Icon name="arrow" /></span><span>{item.description}</span><small>{covers.length} creations</small></button>; })}</div>
          {!collections.length && <div className="world-empty"><Icon name="folder" /><h2>No collections yet.</h2><p>Collections will appear here.</p></div>}
        </>}
      </section>
      <footer className="world-profile-footer"><span>Explore. Publish. Share.</span><span>Flumen</span></footer>
      {editing && <EditProfileDialog profile={profile} onClose={() => setEditing(false)} onSave={(value) => { setProfile(value); void refresh(); }} />}
    </div>
  );
}

function SubscriberCount({ creator, fallback }: { creator: Creator; fallback: number }) {
  const value = useCreatorSubscription(creator);
  const count = value.ready ? value.subscriberCount : fallback;
  return <small className="world-profile-subscribers">{formatCount(count)} {count === 1 ? "subscriber" : "subscribers"}</small>;
}
