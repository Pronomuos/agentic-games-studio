import { Link } from "react-router-dom";
import { GameCoverPlaceholder } from "../GameCoverPlaceholder";
import { formatCount } from "../../lib/api";
import { gameThumbnailCoverStyle } from "../../lib/game-gradient";
import type { Game } from "../../types";

export function ClipCard({ game, onOpen }: { game: Game; onOpen: () => void }) {
  const coverStyle = game.thumbnailUrl ? gameThumbnailCoverStyle(game.thumbnailUrl) : undefined;

  return (
    <article className="feed-clip-card">
      <button
        type="button"
        className="feed-clip-cover"
        style={coverStyle}
        onClick={onOpen}
        aria-label={`Open ${game.title}`}
      >
        {!game.thumbnailUrl && (
          <GameCoverPlaceholder gameId={game.id} title={game.title} category={game.category} variant="portrait" />
        )}
        <span className="feed-clip-play" aria-hidden="true">
          ▶
        </span>
        <span className="feed-clip-stats">
          <span>▶ {formatCount(game.playCount)}</span>
          <span>♥ {formatCount(game.likeCount)}</span>
        </span>
      </button>
      <div className="feed-clip-meta">
        <Link to={`/@${game.creator.handle}`} className="feed-clip-creator" onClick={(e) => e.stopPropagation()}>
          @{game.creator.handle}
        </Link>
        <p className="feed-clip-title">{game.title}</p>
      </div>
    </article>
  );
}
