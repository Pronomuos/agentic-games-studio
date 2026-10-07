import type { ReactNode } from "react";
import { CommentsPanelBody } from "./CommentsPanelBody";
import { FeedGameDetailsPanel } from "./FeedGameDetailsPanel";
import { FeedPlayerControlsOutsideColumn, type PlayerControlProps } from "./FeedPlayerControls";
import { FeedTikTokRail, FeedTikTokRailActions } from "./FeedTikTokRail";
import type { Game } from "../../types";
import type { useClipSlideCore } from "./useClipSlideCore";

type Core = ReturnType<typeof useClipSlideCore>;

export function ClipSlideSocialChrome({
  game,
  active,
  wideLayout,
  commentsOpen,
  detailsOpen,
  onOpenComments,
  onOpenDetails,
  core,
}: {
  game: Game;
  active: boolean;
  wideLayout: boolean;
  commentsOpen: boolean;
  detailsOpen: boolean;
  onOpenComments: () => void;
  onOpenDetails: () => void;
  core: Core;
}) {
  if (!active || core.fullscreen) return null;
  return (
    <FeedTikTokRail
      game={game}
      core={core}
      commentsOpen={commentsOpen}
      detailsOpen={detailsOpen}
      onOpenComments={onOpenComments}
      onOpenDetails={onOpenDetails}
      wideLayout={wideLayout}
    />
  );
}

export function ClipSlideOuterWrap({
  wideLayout,
  active,
  commentsOpen,
  detailsOpen,
  fullscreen,
  game,
  core,
  playerProps,
  onOpenComments,
  onOpenDetails,
  onCloseComments,
  onCloseDetails,
  onCommentCountChange,
  children,
}: {
  wideLayout: boolean;
  active: boolean;
  commentsOpen: boolean;
  detailsOpen: boolean;
  fullscreen: boolean;
  game: Game;
  core: Core;
  playerProps: PlayerControlProps;
  onOpenComments: () => void;
  onOpenDetails: () => void;
  onCloseComments: () => void;
  onCloseDetails: () => void;
  onCommentCountChange: (count: number) => void;
  children: ReactNode;
}) {
  // Reserve the same right-column width for every desktop slide so inactive
  // cards stay horizontally aligned with the active card while scrolling.
  const desktopCluster = wideLayout;

  if (desktopCluster) {
    return (
      <div
        className={[
          "feed-slide-cluster",
          "feed-slide-cluster-tiktok",
          "feed-slide-cluster-player-outside",
          fullscreen ? "feed-slide-cluster-fullscreen" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {children}
        {!fullscreen && (
          <>
            <div className="feed-slide-right-chrome">
              {active && (
                <>
                  <FeedPlayerControlsOutsideColumn {...playerProps} />
                  <FeedTikTokRailActions
                    game={game}
                    core={core}
                    commentsOpen={commentsOpen}
                    detailsOpen={detailsOpen}
                    onOpenComments={onOpenComments}
                    onOpenDetails={onOpenDetails}
                    placement="aside"
                    profileOpensDetails
                  />
                </>
              )}
            </div>
            {active && commentsOpen && (
              <aside className="clip-comments-dock" aria-label={`Comments: ${game.title}`}>
                <CommentsPanelBody
                  gameId={game.id}
                  gameTitle={game.title}
                  commentCount={game.commentCount}
                  onClose={onCloseComments}
                  onCountChange={onCommentCountChange}
                />
              </aside>
            )}
            {active && detailsOpen && (
              <aside className="clip-details-dock clip-comments-dock" aria-label={`About: ${game.title}`}>
                <FeedGameDetailsPanel game={game} core={core} onClose={onCloseDetails} layout="dock" />
              </aside>
            )}
          </>
        )}
      </div>
    );
  }

  return children;
}
