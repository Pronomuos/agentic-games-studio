import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { GameCard } from "../components/GameCard";
import { api, formatCount } from "../lib/api";
import { useAuth } from "../state/auth";
import type { Profile } from "../types";
import { PRODUCT_NAME } from "../lib/brand";
export function ProfilePage() {
  const params = useParams(); const handle = (params.handle ?? "").replace(/^@/, ""); const [profile, setProfile] = useState<Profile | null>(null); const { session, showAuth } = useAuth();
  useEffect(() => { void api<Profile>(`/api/creators/${encodeURIComponent(handle)}`).then(setProfile); }, [handle]);
  if (!profile) return <div className="page"><div className="profile-banner skeleton"/></div>;
  const follow = async () => { if (!session) return showAuth(follow); const result = await api<{ following: boolean }>(`/api/creators/${profile.userId}/follow`, { method: profile.following ? "DELETE" : "PUT", body: "{}" }); setProfile({ ...profile, following: result.following, followerCount: profile.followerCount + (result.following ? 1 : -1) }); };
  return <div className="page profile-page"><div className="profile-banner"><div className="profile-avatar">{profile.avatarUrl ? <img src={profile.avatarUrl} alt=""/> : profile.displayName.slice(0, 1)}</div><div><span className="eyebrow">CREATOR</span><h1>{profile.displayName}</h1><p>@{profile.handle} · {formatCount(profile.followerCount)} followers · {profile.games.length} games</p><div className="profile-bio">{profile.bio || `Browser game creator on ${PRODUCT_NAME}.`}</div></div><button className={profile.following ? "subscribed" : "subscribe"} onClick={follow}>{profile.following ? "Following" : "Follow"}</button></div><div className="section-head"><div><h2>Creator games</h2><p>All published projects</p></div></div><div className="game-grid">{profile.games.map((game) => <GameCard game={game} key={game.id}/>)}</div></div>;
}
