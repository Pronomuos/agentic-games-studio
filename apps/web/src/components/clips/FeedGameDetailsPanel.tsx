import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { formatCount } from "../../lib/api";
import type { Game } from "../../types";
import type { useClipSlideCore } from "./useClipSlideCore";
import { FeedPanelHeader } from "./FeedPanelHeader";

type Core = ReturnType<typeof useClipSlideCore>;

function formatPublished(iso: string | null) {
  if (!iso) return "Recently";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Recently";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function SidePanelBody({ game, core, onClose }: { game: Game; core: Core; onClose: () => void }) {
  const [descExpanded, setDescExpanded] = useState(false);
  const desc = game.description?.trim() || "The creator has not added a description yet.";
  const longDesc = desc.length > 160;

  return (
    <>
      <div className="feed-about-channel feed-panel-ink-rule">
        <Link to={`/@${game.creator.handle}`} className="feed-about-channel-link" onClick={onClose}>
          <span className="feed-about-channel-avatar">
            {game.creator.avatarUrl ? <img src={game.creator.avatarUrl} alt="" /> : game.creator.displayName.slice(0, 1)}
          </span>
          <span className="feed-about-channel-text">
            <b>{game.creator.displayName}</b>
            <small>@{game.creator.handle}</small>
          </span>
        </Link>
        <button type="button" className={core.following ? "feed-follow subscribed" : "feed-follow"} onClick={core.follow}>
          {core.following ? "Subscribed" : "Subscribe"}
        </button>
      </div>

      <div className="feed-about-desc feed-panel-ink-rule">
        <p className="feed-about-meta">
          <strong>{formatCount(game.playCount)} plays</strong>
          <span aria-hidden="true"> · </span>
          <span>{formatPublished(game.publishedAt)}</span>
        </p>
        <p className={`feed-about-text ${descExpanded ? "expanded" : ""}`}>{desc}</p>
        {longDesc && (
          <button type="button" className="feed-about-more" onClick={() => setDescExpanded((v) => !v)} aria-expanded={descExpanded}>
            {descExpanded ? "Show less" : "…more"}
          </button>
        )}
        {game.tags.length > 0 && (
          <div className="feed-about-tags">
            {game.tags.map((tag) => (
              <span key={tag}>#{tag.replace(/^#/, "")}</span>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export function FeedGameDetailsPanel({
  game,
  core,
  onClose,
  layout,
}: {
  game: Game;
  core: Core;
  onClose: () => void;
  layout: "dock" | "sheet";
}) {
  const body = (
    <div className="feed-about-body feed-panel-body">
      <SidePanelBody game={game} core={core} onClose={onClose} />
    </div>
  );

  if (layout === "dock") {
    return (
      <div className="clip-details-panel clip-comments-panel">
        <FeedPanelHeader title="Description" subtitle={game.title} onClose={onClose} />
        {body}
      </div>
    );
  }

  return body;
}

export function FeedAboutSheet({
  game,
  core,
  open,
  onClose,
}: {
  game: Game;
  core: Core;
  open: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="feed-about-backdrop open" role="presentation" onClick={onClose}>
      <div className="feed-about-sheet feed-about-sheet-side" role="dialog" aria-labelledby="feed-about-title" onClick={(event) => event.stopPropagation()}>
        <div className="clip-comments-drag-zone" aria-hidden="true">
          <span className="clip-comments-handle" />
        </div>
        <FeedPanelHeader title="Description" subtitle={game.title} titleId="feed-about-title" onClose={onClose} />
        <FeedGameDetailsPanel game={game} core={core} onClose={onClose} layout="sheet" />
      </div>
    </div>
  );
}
