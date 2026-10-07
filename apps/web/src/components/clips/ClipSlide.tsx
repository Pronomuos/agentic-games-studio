import { Icon } from "../Icon";
import { ClipSlideOuterWrap, ClipSlideSocialChrome } from "./ClipSlideChrome";
import { FeedAboutSheet } from "./FeedGameDetailsPanel";
import { FeedShortsPausePlay } from "./FeedMetaCaption";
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
  commentsOpen = false,
  detailsOpen = false,
  wideLayout = false,
  volume,
  muted,
  onVolumeChange,
  onMutedChange,
}: {
  game: Game;
  active: boolean;
  prefetch: boolean;
  onOpenComments: () => void;
  onCloseComments: () => void;
  onOpenDetails: () => void;
  onCloseDetails: () => void;
  commentsOpen?: boolean;
  detailsOpen?: boolean;
  wideLayout?: boolean;
  volume: number;
  muted: boolean;
  onVolumeChange: (volume: number) => void;
  onMutedChange: (muted: boolean) => void;
}) {
  const core = useClipSlideCore({ game, active, prefetch, volume, muted });

  const playerProps: PlayerControlProps = {
    playing: core.playing && active,
    paused: core.paused,
    muted,
    volume,
    onMutedChange,
    onVolumeChange,
    fullscreen: core.fullscreen,
    onToggleFullscreen: core.toggleFullscreen,
    onTogglePaused: core.togglePaused,
  };

  const showMobileStrip = !wideLayout && playerProps.playing;

  const slide = (
    <section
      ref={core.slideRef}
      className={[
        "feed-slide",
        "feed-ux-tiktok",
        active ? "feed-slide-active feed-slide-tiktok-ux" : "",
        core.fullscreen ? "feed-slide-fullscreen" : "",
        core.paused ? "feed-slide-paused" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-game-id={game.id}
    >
      {showMobileStrip && <FeedPlayerControlsStrip {...playerProps} />}

      <div className="feed-stage">
        {active && core.playing && core.detail?.playUrl ? (
          <iframe
            ref={core.iframeRef}
            src={core.detail.playUrl}
            title={game.title}
            sandbox="allow-scripts allow-same-origin allow-pointer-lock"
            allow="autoplay; fullscreen; gamepad"
            onLoad={() => {
              core.syncAudio();
              core.syncPlayback();
            }}
          />
        ) : (
          <button type="button" className="feed-poster" style={core.coverStyle} onClick={core.play} disabled={!core.detail?.playUrl && prefetch}>
            <span className="giant-play">▶</span>
            <b>{core.detail?.playUrl ? "Play" : "…"}</b>
          </button>
        )}
        {active && core.playing && core.paused && !core.fullscreen && <FeedShortsPausePlay onResume={core.togglePaused} />}
      </div>

      {core.fullscreen && core.playing && (
        <div className="feed-fullscreen-controls">
          <button type="button" onClick={() => onMutedChange(!muted)} aria-label={muted ? "Turn sound on" : "Mute sound"}>
            <Icon name={muted || volume === 0 ? "muted" : "volume"} />
          </button>
          <button type="button" onClick={core.togglePaused} aria-label={core.paused ? "Resume game" : "Pause game"} aria-pressed={core.paused}>
            <Icon name={core.paused ? "play" : "pause"} />
          </button>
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
  );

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
        slide={slide}
      />
      <FeedAboutSheet game={game} core={core} open={!wideLayout && detailsOpen} onClose={onCloseDetails} />
    </>
  );
}
