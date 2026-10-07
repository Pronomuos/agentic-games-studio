import { Link } from "react-router-dom";
import { Icon } from "../Icon";
import { formatCount } from "../../lib/api";
import { FeedMetaCaption } from "./FeedMetaCaption";
import type { Game } from "../../types";
import type { useClipSlideCore } from "./useClipSlideCore";

type Core = ReturnType<typeof useClipSlideCore>;

function RailActionStat({ label, placement }: { label: string; placement: "overlay" | "aside" }) {
  return <span className={`feed-rail-stat feed-rail-stat-gap ${placement === "aside" ? "feed-rail-stat-ink" : ""}`}>{label}</span>;
}

export function FeedTikTokRailActions({
  game,
  core,
  commentsOpen,
  detailsOpen,
  onOpenComments,
  onOpenDetails,
  placement,
  profileOpensDetails,
}: {
  game: Game;
  core: Core;
  commentsOpen: boolean;
  detailsOpen: boolean;
  onOpenComments: () => void;
  onOpenDetails: () => void;
  placement: "overlay" | "aside";
  profileOpensDetails: boolean;
}) {
  const railClass =
    placement === "aside" ? "feed-tiktok-rail-aside" : "feed-rail feed-rail-tiktok feed-rail-tiktok-overlay";

  const avatarInner = game.creator.avatarUrl ? (
    <img src={game.creator.avatarUrl} alt="" />
  ) : (
    game.creator.displayName.slice(0, 1)
  );

  return (
    <div className={railClass} aria-label="Game actions">
      <div className="feed-rail-action feed-rail-action-tiktok feed-rail-profile-action">
        {profileOpensDetails ? (
          <button
            type="button"
            className={`feed-rail-avatar ${detailsOpen ? "active" : ""}`}
            onClick={onOpenDetails}
            aria-label={`About ${game.title}`}
            aria-pressed={detailsOpen}
          >
            {avatarInner}
          </button>
        ) : (
          <Link to={`/@${game.creator.handle}`} className="feed-rail-avatar" aria-label={`@${game.creator.handle}`}>
            {avatarInner}
          </Link>
        )}
        <RailActionStat placement={placement} label="Info" />
      </div>

      <div className="feed-rail-action feed-rail-action-tiktok">
        <button type="button" className={`feed-rail-icon-btn ${core.liked ? "liked" : ""}`} onClick={core.like} aria-label="Like">
          <Icon name="heart" />
        </button>
        <RailActionStat placement={placement} label={formatCount(core.likeCount)} />
      </div>

      <div className="feed-rail-action feed-rail-action-tiktok">
        <button
          type="button"
          className={`feed-rail-icon-btn ${commentsOpen ? "active" : ""}`}
          onClick={onOpenComments}
          aria-label="Comments"
          aria-pressed={commentsOpen}
        >
          <Icon name="message" />
        </button>
        <RailActionStat placement={placement} label={formatCount(game.commentCount)} />
      </div>

      <div className="feed-rail-action feed-rail-action-tiktok">
        <button type="button" className="feed-rail-icon-btn" onClick={core.save} aria-label="Save">
          <Icon name="bookmark" />
        </button>
        <RailActionStat placement={placement} label="Save" />
      </div>

      <div className="feed-rail-action feed-rail-action-tiktok feed-rail-action-tiktok-last">
        <button type="button" className="feed-rail-icon-btn" onClick={core.share} aria-label="Share">
          <Icon name="share" />
        </button>
        <RailActionStat placement={placement} label="Share" />
      </div>
    </div>
  );
}

export function FeedTikTokRail({
  game,
  core,
  commentsOpen,
  detailsOpen,
  onOpenComments,
  onOpenDetails,
  wideLayout,
}: {
  game: Game;
  core: Core;
  commentsOpen: boolean;
  detailsOpen: boolean;
  onOpenComments: () => void;
  onOpenDetails: () => void;
  wideLayout: boolean;
}) {
  return (
    <>
      {!wideLayout && (
        <FeedTikTokRailActions
          game={game}
          core={core}
          commentsOpen={commentsOpen}
          detailsOpen={detailsOpen}
          onOpenComments={onOpenComments}
          onOpenDetails={onOpenDetails}
          placement="overlay"
          profileOpensDetails
        />
      )}
      <FeedMetaCaption game={game} core={core} onOpenDetails={onOpenDetails} />
    </>
  );
}
