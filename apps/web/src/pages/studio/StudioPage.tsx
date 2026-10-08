import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { GameCoverPlaceholder } from "../../components/GameCoverPlaceholder";
import { Icon } from "../../components/Icon";
import { api, formatCount } from "../../lib/api";

type StudioGame = {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  playCount: number;
  likeCount: number;
  commentCount: number;
};

export function StudioPage() {
  const [games, setGames] = useState<StudioGame[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [analytics, setAnalytics] = useState({ plays: 0, likes: 0, comments: 0, subscribers: 0 });
  const studioEmpty = loaded && games.length === 0;

  useEffect(() => {
    void Promise.all([api<StudioGame[]>("/api/studio/games"), api<typeof analytics>("/api/studio/analytics")]).then(
      ([gameRows, totals]) => {
        setGames(gameRows);
        setAnalytics(totals);
        setLoaded(true);
      },
    );
  }, []);
  return (
    <div className="page studio-page">
      <div className="studio-heading">
        <div>
          <span className="eyebrow">CREATOR STUDIO</span>
          <h1>Your games</h1>
          <p>Stats and game details.</p>
        </div>
        {loaded && !studioEmpty && <StudioGameCta label="Add game" />}
      </div>
      {loaded && !studioEmpty && (
        <div className="metric-grid">
          <Metric label="Plays" value={analytics.plays} />
          <Metric label="Likes" value={analytics.likes} />
          <Metric label="Comments" value={analytics.comments} />
          <Metric label="Subscribers" value={analytics.subscribers} />
        </div>
      )}
      {loaded && (
      <section className={studioEmpty ? "studio-empty-panel" : "studio-list"}>
        {games.length > 0 && (
          <div className="studio-list-head"><b>Game</b><b>Engagement</b><span /></div>
        )}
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
              <span><b>{game.title}</b></span>
            </div>
            <span className="studio-engagement">
              <span className="studio-engagement-stat">
                <Icon name="play" className="studio-engagement-icon" />
                {formatCount(game.playCount)}
              </span>
              <span className="studio-engagement-stat">
                <Icon name="heart" className="studio-engagement-icon" />
                {formatCount(game.likeCount)}
              </span>
              <span className="studio-engagement-stat">
                <Icon name="message" className="studio-engagement-icon" />
                {formatCount(game.commentCount)}
              </span>
            </span>
            <Link to={`/studio/games/${game.id}`}>Manage →</Link>
          </div>
        )) : (
          <div className="studio-empty-state"><b>Publish your first game</b><StudioGameCta label="Publish game" /></div>
        )}
      </section>
      )}
    </div>
  );
}

function StudioGameCta({ label }: { label: string }) {
  return (
    <Link className="primary studio-add-game" to="/studio/connect">
      {label}
    </Link>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="metric"><span>{label}</span><b>{formatCount(value)}</b><i>all time</i></div>;
}
