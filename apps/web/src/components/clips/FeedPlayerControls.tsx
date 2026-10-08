import type { ReactNode } from "react";
import { Icon } from "../Icon";

export type PlayerControlProps = {
  playing: boolean;
  paused: boolean;
  muted: boolean;
  volume: number;
  onMutedChange: (muted: boolean) => void;
  onVolumeChange: (volume: number) => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onTogglePaused: () => void;
};

type VolumeSurface = "strip" | "outside";

function PlayerRailAction({ last, children }: { last?: boolean; children: ReactNode }) {
  return (
    <div
      className={[
        "feed-rail-action",
        "feed-rail-action-tiktok",
        "feed-player-rail-action",
        last ? "feed-rail-action-tiktok-last" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </div>
  );
}

function MuteButton({
  muted,
  volume,
  onMutedChange,
}: {
  muted: boolean;
  volume: number;
  onMutedChange: (muted: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={`feed-rail-icon-btn ${muted || volume === 0 ? "muted-active" : ""}`}
      onClick={() => onMutedChange(!muted)}
      aria-label={muted ? "Turn sound on" : "Mute sound"}
      aria-pressed={muted}
    >
      <Icon name={muted || volume === 0 ? "muted" : "volume"} />
    </button>
  );
}

export function FeedVolumeControl({
  muted,
  volume,
  onMutedChange,
  onVolumeChange,
  surface = "outside",
}: Pick<PlayerControlProps, "muted" | "volume" | "onMutedChange" | "onVolumeChange"> & {
  surface?: VolumeSurface;
}) {
  return (
    <div className={`feed-volume-block feed-volume-shorts-hover feed-volume-surface-${surface}`} aria-label="Volume">
      <div className="feed-volume-shorts-stack">
        <MuteButton muted={muted} volume={volume} onMutedChange={onMutedChange} />
        <div className="feed-volume-shorts-slider-pane">
          <div className="feed-volume-shorts-slider-track">
            <input
              type="range"
              className="feed-volume-shorts-range"
              min="0"
              max="1"
              step="0.05"
              value={muted ? 0 : volume}
              onChange={(event) => onVolumeChange(Number(event.target.value))}
              aria-label="Game volume"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function PlayerControlsColumn({ props, className }: { props: PlayerControlProps; className: string }) {
  return (
    <div className={className} aria-label="Player">
      <PlayerRailAction last>
        <button
          type="button"
          className={`feed-rail-icon-btn ${props.fullscreen ? "active" : ""}`}
          onClick={props.onToggleFullscreen}
          aria-label={props.fullscreen ? "Exit full screen" : "Enter full screen"}
          aria-pressed={props.fullscreen}
        >
          <Icon name={props.fullscreen ? "fullscreenExit" : "fullscreen"} />
        </button>
      </PlayerRailAction>

      {/* TEMP: pause + volume disabled */}
      {false && (
        <>
          <PlayerRailAction>
            <button
              type="button"
              className={`feed-rail-icon-btn ${props.paused ? "active" : ""}`}
              onClick={props.onTogglePaused}
              aria-label={props.paused ? "Resume game" : "Pause game"}
              aria-pressed={props.paused}
            >
              <Icon name={props.paused ? "play" : "pause"} />
            </button>
          </PlayerRailAction>

          <PlayerRailAction last>
            <FeedVolumeControl
              muted={props.muted}
              volume={props.volume}
              onMutedChange={props.onMutedChange}
              onVolumeChange={props.onVolumeChange}
              surface={className.includes("strip") ? "strip" : "outside"}
            />
          </PlayerRailAction>
        </>
      )}
    </div>
  );
}

/** Mobile fallback: strip above iframe. */
export function FeedPlayerControlsStrip(props: PlayerControlProps) {
  if (!props.playing) return null;
  return <PlayerControlsColumn props={props} className="feed-player-strip" />;
}

/** Desktop: top of right column beside card. */
export function FeedPlayerControlsOutsideColumn(props: PlayerControlProps) {
  if (!props.playing) return null;
  return <PlayerControlsColumn props={props} className="feed-player-outside-top" />;
}
