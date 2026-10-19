import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { WorldGrid, WorldGridSkeleton } from "../components/worlds/WorldCard";
import { EditProfileDialog } from "../components/worlds/EditProfileDialog";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { copyLink } from "../lib/worlds";
import { useAuth } from "../state/auth";
import { showToast } from "../lib/toast";
import type { Game, Profile } from "../types";

export function ProfilePage() {
  const { handle: rawHandle = "" } = useParams();
  const handle = rawHandle.replace(/^@/, "");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState("worlds");
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [following, setFollowing] = useState(false);
  const { session, profile: viewer, loading: authLoading, showAuth, refresh } = useAuth();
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
  async function follow() {
    if (!profile) return;
    const current = profile;
    async function updateFollowing() {
      setFollowing(true);
      try {
        const result = await api<{ following: boolean }>(`/api/creators/${current.userId}/follow`, { method: current.following ? "DELETE" : "PUT", body: "{}" });
        setProfile({ ...current, following: result.following });
      } catch { showToast("Couldn't update following. Try again.", "error"); } finally { setFollowing(false); }
    }
    if (!session) return showAuth(() => void updateFollowing());
    await updateFollowing();
  }
  if (error) return <div className="world-page world-empty"><Icon name="compass" /><h1>This corner is still undiscovered.</h1><p>We couldn't find this profile. Check the link and try again.</p><Link className="world-button" to="/">Back home</Link></div>;
  if (!profile) return <div className="world-profile"><div className="world-profile-loading" /><WorldGridSkeleton /></div>;
  const collections = profile.collections ?? [];
  const collection = collections.find((item) => item.id === collectionId);
  const worlds = collection ? profile.games.filter((world) => collection.worldIds.includes(world.id)) : profile.games;
  const cover = profile.coverUrl;
  return (
    <div className="world-profile">
      <div className={`world-profile-cover${cover ? " has-image" : ""}`} style={cover ? { backgroundImage: `url("${cover}")` } : undefined}><span className="world-profile-cover-note">A little corner of the internet.</span></div>
      <header className="world-profile-header">
        <div className="world-profile-avatar" aria-hidden="true">{profile.avatarUrl ? <img src={profile.avatarUrl} alt="" /> : <span>{profile.displayName.slice(0, 1)}</span>}</div>
        <div className="world-profile-identity">
          <h1>{profile.displayName}<span>@{profile.handle}</span></h1>
          <p>{profile.bio || "Places, ideas, and little things worth sharing."}</p>
          <button className="world-profile-link" type="button" onClick={() => void copyLink(`/@${profile.handle}`)}><Icon name="link" />{window.location.host}/@{profile.handle}<Icon name="share" /></button>
        </div>
        <div className="world-profile-actions">
          <button type="button" className="world-button" onClick={() => void copyLink(`/@${profile.handle}`)}><Icon name="share" />Share profile</button>
          {ownProfile ? <button type="button" className="world-button" onClick={() => setEditing(true)}><Icon name="edit" />Edit profile</button> : <button type="button" className={`world-button${profile.following ? "" : " primary-world"}`} onClick={() => void follow()} disabled={following}>{profile.following ? <><Icon name="check" />Following</> : "Follow"}</button>}
        </div>
      </header>
      <div className="world-profile-tabs" role="tablist" aria-label="Profile content">
        <button type="button" id="profile-worlds-tab" role="tab" aria-controls="profile-content" aria-selected={tab === "worlds"} onClick={() => { setTab("worlds"); setCollectionId(null); }}><Icon name="globe" />Worlds<span>{profile.games.length}</span></button>
        <button type="button" id="profile-collections-tab" role="tab" aria-controls="profile-content" aria-selected={tab === "collections"} onClick={() => { setTab("collections"); setCollectionId(null); }}><Icon name="folder" />Collections<span>{collections.length}</span></button>
      </div>
      <section id="profile-content" role="tabpanel" aria-labelledby={`profile-${tab}-tab`} className="world-profile-content">
        {tab === "worlds" || collection ? <>
          <div className="world-section-heading"><div>{collection && <button type="button" className="world-text-button" onClick={() => setCollectionId(null)}><Icon name="back" />All collections</button>}<h2>{collection?.title ?? (ownProfile ? "My worlds" : `${profile.displayName.split(" ")[0]}'s worlds`)}</h2><p>{collection?.description ?? "Places to explore. Ideas to play with. Things to share."}</p></div><span className="world-section-note"><Icon name="info" />A closer look on hover</span></div>
          {worlds.length ? <WorldGrid worlds={worlds} /> : <div className="world-empty"><Icon name="globe" /><h2>A world of possibilities.</h2><p>{ownProfile ? "Your first world belongs here. A model, a garden, an experiment — make it yours." : "Something new is taking shape here. Check back soon."}</p>{ownProfile && <Link className="world-button primary-world" to="/studio/publish"><Icon name="plus" />Add your first world</Link>}</div>}
        </> : <>
          <div className="world-section-heading"><div><h2>A few things that belong together</h2><p>Little collections, with a little intention.</p></div></div>
          <div className="world-collections">{collections.map((item) => { const covers = profile.games.filter((world) => item.worldIds.includes(world.id)); return <button type="button" className="world-collection" key={item.id} onClick={() => setCollectionId(item.id)}><span className="world-collection-art">{covers.slice(0, 3).map((world) => <img key={world.id} src={world.thumbnailUrl ?? ""} alt="" />)}</span><span className="world-collection-title">{item.title}<Icon name="arrow" /></span><span>{item.description}</span><small>{covers.length} worlds</small></button>; })}</div>
          {!collections.length && <div className="world-empty"><Icon name="folder" /><h2>No collections yet.</h2><p>A little space for worlds that belong together.</p></div>}
        </>}
      </section>
      <footer className="world-profile-footer"><span>Made for the joy of making.</span><span>Shared on flumen</span></footer>
      {editing && <EditProfileDialog profile={profile} onClose={() => setEditing(false)} onSave={(value) => { setProfile(value); void refresh(); }} />}
    </div>
  );
}
