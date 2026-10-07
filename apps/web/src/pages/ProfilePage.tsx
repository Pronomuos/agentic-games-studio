import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ClipCard } from "../components/clips/ClipCard";
import { api, formatCount } from "../lib/api";
import { feedGamePath } from "../lib/feed-path";
import { useAuth } from "../state/auth";
import type { Profile } from "../types";
import { PRODUCT_NAME } from "../lib/brand";

export function ProfilePage() {
  const params = useParams();
  const navigate = useNavigate();
  const handle = (params.handle ?? "").replace(/^@/, "");
  const [profile, setProfile] = useState<Profile | null>(null);
  const { session, showAuth } = useAuth();

  const openGame = (gameId: string) => {
    navigate(feedGamePath(gameId, "new"));
  };

  useEffect(() => {
    void api<Profile>(`/api/creators/${encodeURIComponent(handle)}`).then(setProfile);
  }, [handle]);

  if (!profile) {
    return (
      <div className="page profile-page">
        <div className="profile-header skeleton" />
      </div>
    );
  }

  const subscribe = async () => {
    if (!session) return showAuth(subscribe);
    const result = await api<{ following: boolean }>(`/api/creators/${profile.userId}/follow`, {
      method: profile.following ? "DELETE" : "PUT",
      body: "{}",
    });
    setProfile({
      ...profile,
      following: result.following,
      followerCount: profile.followerCount + (result.following ? 1 : -1),
    });
  };

  const bio = profile.bio || `Browser game creator on ${PRODUCT_NAME}.`;

  return (
    <div className="page profile-page">
      <header className="profile-header">
        <div className="profile-header-top">
          <div className="profile-header-avatar">
            {profile.avatarUrl ? <img src={profile.avatarUrl} alt="" /> : profile.displayName.slice(0, 1)}
          </div>
          <div className="profile-header-copy">
            <div className="profile-header-title-row">
              <h1>{profile.displayName}</h1>
              <button
                type="button"
                className={profile.following ? "profile-sub subscribed" : "profile-sub"}
                onClick={subscribe}
              >
                {profile.following ? "Subscribed" : "Subscribe"}
              </button>
            </div>
            <p className="profile-header-meta">
              @{profile.handle} · {formatCount(profile.followerCount)} subscribers · {profile.games.length}{" "}
              {profile.games.length === 1 ? "game" : "games"}
            </p>
          </div>
        </div>
        <p className="profile-header-bio">{bio}</p>
      </header>

      <div className="section-head">
        <div>
          <h2>Games</h2>
          <p>Published on {PRODUCT_NAME}</p>
        </div>
      </div>
      <div className="feed-clip-grid profile-games-grid">
        {profile.games.map((game) => (
          <ClipCard key={game.id} game={game} onOpen={() => openGame(game.id)} />
        ))}
      </div>
    </div>
  );
}
