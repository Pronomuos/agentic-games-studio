import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { GameCoverPlaceholder } from "../../components/GameCoverPlaceholder";
import { api, formatCount } from "../../lib/api";

type StudioGame = {
  id: string;
  title: string;
  visibility: string;
  thumbnailUrl: string | null;
  playCount: number;
  likeCount: number;
  commentCount: number;
  updatedAt: string;
  deployment?: { status: string };
};

export function StudioPage() {
  const [games, setGames] = useState<StudioGame[]>([]);
  const [analytics, setAnalytics] = useState({ plays: 0, likes: 0, comments: 0, subscribers: 0 });
  useEffect(() => {
    void Promise.all([api<StudioGame[]>("/api/studio/games"), api<typeof analytics>("/api/studio/analytics")]).then(
      ([gameRows, totals]) => {
        setGames(gameRows);
        setAnalytics(totals);
      },
    );
  }, []);
  return (
    <div className="page studio-page">
      <div className="studio-heading">
        <div><span className="eyebrow">CREATOR STUDIO</span><h1>Your games</h1><p>Releases, updates, and live stats in one place.</p></div>
        <Link className="primary" to="/studio/connect">＋ New game</Link>
      </div>
      <div className="metric-grid">
        <Metric label="Plays" value={analytics.plays} />
        <Metric label="Likes" value={analytics.likes} />
        <Metric label="Comments" value={analytics.comments} />
        <Metric label="Subscribers" value={analytics.subscribers} />
      </div>
      <section className="studio-list">
        <div className="studio-list-head"><b>Game</b><b>Status</b><b>Plays</b><b>Engagement</b><span /></div>
        {games.length ? games.map((game) => (
          <div className="studio-row" key={game.id}>
            <div className="studio-game">
              <div className="studio-thumb">
                {game.thumbnailUrl ? (
                  <img src={game.thumbnailUrl} alt="" />
                ) : (
                  <GameCoverPlaceholder gameId={game.id} title={game.title} variant="square" />
                )}
              </div>
              <span><b>{game.title}</b><small>Updated {new Date(game.updatedAt).toLocaleDateString("en")}</small></span>
            </div>
            <span className={`status ${game.visibility}`}>
              {game.visibility === "public" ? "Published" : game.visibility === "unlisted" ? "Unlisted" : game.deployment?.status === "validating" ? "Validating" : "Draft"}
            </span>
            <span>{formatCount(game.playCount)}</span>
            <span>♥ {formatCount(game.likeCount)} · ◌ {formatCount(game.commentCount)}</span>
            <Link to={`/studio/games/${game.id}`}>Manage →</Link>
          </div>
        )) : (
          <div className="empty-state"><b>No games yet</b><p>Connect your agent and publish your first game.</p><Link className="primary" to="/studio/connect">Connect Creator Tools</Link></div>
        )}
      </section>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="metric"><span>{label}</span><b>{formatCount(value)}</b><i>all time</i></div>;
}
