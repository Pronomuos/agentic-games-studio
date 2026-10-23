import { useEffect, useRef } from "react";
import type { Game } from "../../types";
import { GameCoverPlaceholder } from "../GameCoverPlaceholder";

/** Promotional video only; opening the actual world remains a separate action. */
export function WorldPreviewMedia({ world, active = false }: { world: Game; active?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const play = () => { if (!reduced()) void video.current?.play().catch(() => {}); };
  const pause = () => video.current?.pause();
  useEffect(() => { if (active) play(); else pause(); }, [active, world.previewVideoUrl]);
  if (!world.previewVideoUrl) return world.thumbnailUrl ? <img src={world.thumbnailUrl} alt="" loading="lazy" /> : <GameCoverPlaceholder gameId={world.id} title={world.title} variant="landscape" />;
  return <span className="world-preview-video" onPointerEnter={play} onPointerLeave={pause}><video ref={video} src={world.previewVideoUrl} poster={world.thumbnailUrl ?? undefined} muted loop playsInline preload="none" aria-label={`Video preview of ${world.title}`} /><span className="world-video-label" aria-hidden="true">Video preview</span></span>;
}
