import { Link } from "react-router-dom";
import { GameCoverPlaceholder } from "./GameCoverPlaceholder";
import { formatCount, timeAgo } from "../lib/api";
import { feedGamePath } from "../lib/feed-path";
import { gameThumbnailCoverStyle } from "../lib/game-gradient";
import type { Game } from "../types";

export function GameCard({ game, compact = false }: { game: Game; compact?: boolean }) {
  const thumbStyle = game.thumbnailUrl ? gameThumbnailCoverStyle(game.thumbnailUrl, "wide") : undefined;

  return (
    <article className={`game-card ${compact ? "compact" : ""}`}>
      <Link className="game-thumb" to={feedGamePath(game.id)} style={thumbStyle}>
        {game.thumbnailUrl ? (
          <img src={game.thumbnailUrl} alt="" />
        ) : (
          <GameCoverPlaceholder gameId={game.id} title={game.title} category={game.category} variant="landscape" />
        )}
        <span className="play-badge">▶ PLAY</span>
        <span className="engine-badge">{game.engine.replace("_web", "")}</span>
      </Link>
      <div className="game-info">
        {!compact && (
          <Link to={`/@${game.creator.handle}`} className="mini-avatar">
            {game.creator.avatarUrl ? <img src={game.creator.avatarUrl} alt="" /> : game.creator.displayName.slice(0, 1)}
          </Link>
        )}
        <div>
          <Link className="game-title" to={feedGamePath(game.id)}>
            {game.title}
          </Link>
          <Link className="creator-name" to={`/@${game.creator.handle}`}>
            {game.creator.displayName}
          </Link>
          <div className="game-meta">
            {formatCount(game.playCount)} plays · {timeAgo(game.publishedAt)}
          </div>
        </div>
      </div>
    </article>
  );
}

export function GameGridSkeleton() {
  return (
    <div className="game-grid">
      {Array.from({ length: 8 }, (_, i) => (
        <div className="game-card skeleton" key={i}>
          <div className="game-thumb" />
          <div className="skeleton-lines">
            <i />
            <i />
          </div>
        </div>
      ))}
    </div>
  );
}
