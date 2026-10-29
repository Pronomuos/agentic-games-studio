import { GameCoverPlaceholder } from "../GameCoverPlaceholder";
import { Icon } from "../Icon";
import { ShareGameDialog } from "../ShareGameDialog";
import { ClipSlideOuterWrap, ClipSlideSocialChrome } from "./ClipSlideChrome";
import { FeedAboutSheet } from "./FeedGameDetailsPanel";
import { FeedPlayerControlsStrip, type PlayerControlProps } from "./FeedPlayerControls";
import { useClipSlideCore } from "./useClipSlideCore";
import type { Game } from "../../types";

export function ClipSlide({
  game,
  active,
  prefetch,
  onOpenComments,
  onCloseComments,
  onOpenDetails,
  onCloseDetails,
  onCommentCountChange,
  commentsOpen = false,
  detailsOpen = false,
  wideLayout = false,
  volume: _volume,
  muted: _muted,
  onVolumeChange: _onVolumeChange,
  onMutedChange: _onMutedChange,
}: {
  game: Game;
  active: boolean;
  prefetch: boolean;
  onOpenComments: () => void;
  onCloseComments: () => void;
  onOpenDetails: () => void;
  onCloseDetails: () => void;
  onCommentCountChange: (count: number) => void;
  commentsOpen?: boolean;
  detailsOpen?: boolean;
  wideLayout?: boolean;
  volume: number;
  muted: boolean;
  onVolumeChange: (volume: number) => void;
  onMutedChange: (muted: boolean) => void;
}) {
  const core = useClipSlideCore({ game, active, prefetch, volume: _volume, muted: _muted });

  const playerProps: PlayerControlProps = {
    playing: active && !!core.detail?.playUrl,
    paused: false,
    muted: true,
    volume: 0.7,
    onMutedChange: () => {},
    onVolumeChange: () => {},
    fullscreen: core.fullscreen,
    onToggleFullscreen: core.toggleFullscreen,
    onTogglePaused: () => {},
  };

  const showMobileStrip = !wideLayout && playerProps.playing && !core.fullscreen;
  const playUrl = core.detail?.playUrl ?? null;
  const showGame = prefetch && !!playUrl;

  return (
    <>
      <ClipSlideOuterWrap
        wideLayout={wideLayout}
        active={active}
        commentsOpen={commentsOpen}
        detailsOpen={detailsOpen}
        fullscreen={core.fullscreen}
        game={game}
        core={core}
        playerProps={playerProps}
        onOpenComments={onOpenComments}
        onOpenDetails={onOpenDetails}
        onCloseComments={onCloseComments}
        onCloseDetails={onCloseDetails}
        onCommentCountChange={onCommentCountChange}
      >
        <section
          ref={core.slideRef}
          className={[
            "feed-slide",
            "feed-ux-tiktok",
            active ? "feed-slide-active feed-slide-tiktok-ux" : "",
            core.fullscreen ? "feed-slide-fullscreen" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          data-game-id={game.id}
        >
          {showMobileStrip && <FeedPlayerControlsStrip {...playerProps} />}

          <div className="feed-stage">
            {showGame ? (
              <iframe
                key={playUrl}
                ref={core.iframeRef}
                src={playUrl}
                title={game.title}
                sandbox="allow-scripts allow-same-origin allow-pointer-lock"
                allow="autoplay; fullscreen; gamepad"
                loading="eager"
                aria-hidden={!active}
                tabIndex={active ? 0 : -1}
              />
            ) : (
              <div
                className={["feed-poster", !game.thumbnailUrl ? "feed-poster--no-thumb" : ""].filter(Boolean).join(" ")}
                style={core.coverStyle}
                aria-hidden={!active}
              >
                {!game.thumbnailUrl && (
                  <GameCoverPlaceholder gameId={game.id} title={game.title} variant="portrait" showTitle />
                )}
                <div className="feed-poster-ui">
                  <span className="giant-play">{active && !core.detail?.playUrl ? "…" : "▶"}</span>
                  <b>{active && !core.detail?.playUrl ? "Loading…" : "Play"}</b>
                </div>
              </div>
            )}
            {/* TEMP: FeedShortsPausePlay disabled */}
          </div>

          {core.fullscreen && core.playing && (
            <div className="feed-fullscreen-controls">
              <button type="button" onClick={core.toggleFullscreen} aria-label="Exit full screen">
                <Icon name="fullscreenExit" />
              </button>
            </div>
          )}

          {active && !core.fullscreen && (
            <ClipSlideSocialChrome
              game={game}
              active={active}
              wideLayout={wideLayout}
              commentsOpen={commentsOpen}
              detailsOpen={detailsOpen}
              onOpenComments={onOpenComments}
              onOpenDetails={onOpenDetails}
              core={core}
            />
          )}
        </section>
      </ClipSlideOuterWrap>
      <FeedAboutSheet game={game} core={core} open={!wideLayout && detailsOpen} onClose={onCloseDetails} />
      {active && core.shareOpen && <ShareGameDialog gameId={game.id} title={game.title} onClose={core.closeShare} />}
    </>
  );
}
