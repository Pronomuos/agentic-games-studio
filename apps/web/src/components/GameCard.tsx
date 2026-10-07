import { Link } from "react-router-dom";
import { formatCount, timeAgo } from "../lib/api";
import type { Game } from "../types";

const gradients = ["#673de6,#ff4fa7", "#107f7a,#65dda6", "#ee6c2f,#ffd041", "#3359c9,#54caff", "#7e3a98,#fbafdc"];

export function GameCard({ game, compact = false }: { game: Game; compact?: boolean }) {
  const gradient = gradients[game.id.charCodeAt(game.id.length - 1) % gradients.length];
  return <article className={`game-card ${compact ? "compact" : ""}`}>
    <Link className="game-thumb" to={`/games/${game.id}/${game.slug}`} style={!game.thumbnailUrl ? { background: `linear-gradient(135deg, ${gradient})` } : undefined}>
      {game.thumbnailUrl ? <img src={game.thumbnailUrl} alt=""/> : <div className="placeholder-art"><span>{game.title.slice(0, 1)}</span><i/><i/></div>}
      <span className="play-badge">▶ PLAY</span>
      <span className="engine-badge">{game.engine.replace("_web", "")}</span>
    </Link>
    <div className="game-info">
      {!compact && <Link to={`/@${game.creator.handle}`} className="mini-avatar">{game.creator.avatarUrl ? <img src={game.creator.avatarUrl} alt=""/> : game.creator.displayName.slice(0, 1)}</Link>}
      <div><Link className="game-title" to={`/games/${game.id}/${game.slug}`}>{game.title}</Link><Link className="creator-name" to={`/@${game.creator.handle}`}>{game.creator.displayName}</Link><div className="game-meta">{formatCount(game.playCount)} plays · {timeAgo(game.publishedAt)}</div></div>
    </div>
  </article>;
}

export function GameGridSkeleton() { return <div className="game-grid">{Array.from({ length: 8 }, (_, i) => <div className="game-card skeleton" key={i}><div className="game-thumb"/><div className="skeleton-lines"><i/><i/></div></div>)}</div>; }
