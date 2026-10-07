import { Link } from "react-router-dom";
import { Icon } from "../Icon";
import type { Game } from "../../types";
import type { useClipSlideCore } from "./useClipSlideCore";

type Core = ReturnType<typeof useClipSlideCore>;

export function FeedMetaCaption({
  game,
  core,
  onOpenDetails,
}: {
  game: Game;
  core: Core;
  onOpenDetails: () => void;
}) {
  if (core.playing && !core.paused) return null;

  const description = game.description?.trim();
  const tagSuffix = game.tags.length
    ? ` ${game.tags
        .slice(0, 3)
        .map((t) => `#${t.replace(/^#/, "")}`)
        .join(" ")}`
    : "";
  const captionCore = description && description !== game.title ? `${game.title} — ${description}` : game.title;
  const caption = `${captionCore}${tagSuffix}`;
  const showMore = caption.length > 88;

  return (
    <div className="feed-meta feed-meta-shorts">
      <div className="feed-shorts-profile-row">
        <button type="button" className="feed-shorts-avatar" onClick={onOpenDetails} aria-label={`About ${game.creator.displayName}`}>
          {game.creator.avatarUrl ? <img src={game.creator.avatarUrl} alt="" /> : game.creator.displayName.slice(0, 1)}
        </button>
        <Link to={`/@${game.creator.handle}`} className="feed-shorts-channel">
          @{game.creator.handle}
        </Link>
        <button type="button" className={core.following ? "feed-shorts-sub subscribed" : "feed-shorts-sub"} onClick={core.follow}>
          {core.following ? "Subscribed" : "Subscribe"}
        </button>
      </div>
      <p className="feed-shorts-caption">
        <button type="button" className="feed-shorts-caption-open" onClick={onOpenDetails}>
          <span className="feed-shorts-caption-clamp">{caption}</span>
        </button>
        {showMore && (
          <button type="button" className="feed-shorts-more" onClick={onOpenDetails}>
            more
          </button>
        )}
      </p>
    </div>
  );
}

export function FeedShortsPausePlay({ onResume }: { onResume: () => void }) {
  return (
    <button type="button" className="feed-shorts-pause-play" onClick={onResume} aria-label="Resume game">
      <Icon name="play" />
    </button>
  );
}
