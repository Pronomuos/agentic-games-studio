import { Link } from "react-router-dom";
import { formatCount } from "../../lib/api";
import type { Game } from "../../types";

const gradients = ["#673de6,#ff4fa7", "#107f7a,#65dda6", "#ee6c2f,#ffd041", "#3359c9,#54caff", "#7e3a98,#fbafdc"];

export function ClipCard({ game, onOpen }: { game: Game; onOpen: () => void }) {
  const gradient = gradients[game.id.charCodeAt(game.id.length - 1) % gradients.length];
  const coverStyle = game.thumbnailUrl
    ? { backgroundImage: `linear-gradient(#1115,#111d),url(${game.thumbnailUrl})` }
    : { background: `linear-gradient(135deg, ${gradient})` };

  return (
    <article className="feed-clip-card">
      <button type="button" className="feed-clip-cover" style={coverStyle} onClick={onOpen} aria-label={`Open ${game.title}`}>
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
