import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { Game } from "../../types";
import { Icon } from "../Icon";
import { WorldPreviewMedia } from "./WorldPreviewMedia";
import { visibilityLabels, worldPath, worldSummary } from "../../lib/worlds";
import { useWorldLibrary } from "../../state/world-library";
import { WorldReactions } from "./WorldReactions";
import { ShareGameDialog } from "../ShareGameDialog";

export function WorldCard({ world, showAuthor = false }: { world: Game; showAuthor?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [restingHeight, setRestingHeight] = useState<number | undefined>();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const card = useRef<HTMLElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLButtonElement>(null);
  const library = useWorldLibrary();
  const active = expanded || hovered;
  const path = worldPath(world);
  const audience = visibilityLabels[world.visibility];
  const saved = library.has(world.id);
  const clearTimer = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  const measure = () => { if (!active) setRestingHeight(card.current?.getBoundingClientRect().height); };
  const dismiss = () => { clearTimer(); setExpanded(false); setHovered(false); };
  useEffect(() => () => clearTimer(), []);
  useEffect(() => {
    if (!active) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { dismiss(); cover.current?.focus({ preventScroll: true }); } };
    const outside = (event: PointerEvent) => { if (!card.current?.contains(event.target as Node)) dismiss(); };
    const resize = () => dismiss();
    document.addEventListener("keydown", close); document.addEventListener("pointerdown", outside); window.addEventListener("resize", resize);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("pointerdown", outside); window.removeEventListener("resize", resize); };
  }, [active]);
  useLayoutEffect(() => {
    if (!active) { setRestingHeight(undefined); if (surface.current) surface.current.style.top = ""; return; }
    const position = () => {
      if (!card.current || !surface.current) return;
      const top = card.current.getBoundingClientRect().top;
      const height = surface.current.getBoundingClientRect().height;
      const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--world-header")) || 76;
      const bottom = window.innerWidth <= 600 ? 66 : 0;
      const next = Math.max(header + 10, Math.min(top - 4, window.innerHeight - bottom - height - 12));
      surface.current.style.top = `${next - top}px`;
    };
    position(); window.addEventListener("scroll", position, { passive: true });
    return () => window.removeEventListener("scroll", position);
  }, [active]);
  return <article className={`world-card world-story-card${expanded ? " is-expanded" : ""}${hovered ? " is-hovered" : ""}`} ref={card} style={active ? { height: restingHeight } : undefined}
    onPointerEnter={(event) => { if (event.pointerType === "mouse") { clearTimer(); timer.current = setTimeout(() => { measure(); setHovered(true); }, 350); } }}
    onPointerLeave={() => { clearTimer(); setHovered(false); }}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setExpanded(false); }}>
    <div className={`world-card-surface${active ? " world-preview" : ""}`} ref={surface}>
      <button type="button" ref={cover} className="world-cover-button" onClick={() => { measure(); setExpanded(!expanded); }} aria-label={`About ${world.title}`} aria-expanded={active} aria-controls={`world-story-${world.id}`}><div className="world-art"><WorldPreviewMedia world={world} active={active} /></div></button>
      {active && <button type="button" className="world-preview-close" aria-label="Close creation preview" onClick={() => { dismiss(); cover.current?.focus({ preventScroll: true }); }}><Icon name="close" /></button>}
      <div className="world-card-copy" id={`world-story-${world.id}`}>
        <Link className="world-card-title" to={path}>{world.title}</Link>
        {showAuthor ? <Link className="world-byline" to={`/@${world.creator.handle}`}><span className="world-avatar tiny">{world.creator.avatarUrl ? <img src={world.creator.avatarUrl} alt="" /> : world.creator.displayName.slice(0, 1)}</span>{world.creator.displayName}</Link> : <span className="world-audience"><Icon name={audience.icon} />{audience.label}</span>}
        <p>{worldSummary(world)}</p>
        <WorldReactions world={world} share={false} save={!active} />
        {active && <div className="world-preview-actions"><Link className="world-button primary-world" to={path}>Open<Icon name="arrow" /></Link><button type="button" className="world-icon-button" aria-label={`${saved ? "Unsave" : "Save"} ${world.title}`} aria-pressed={saved} onClick={() => library.toggle(world)}><Icon name="bookmark" /></button><button type="button" className="world-icon-button" aria-label={`Share ${world.title}`} disabled={world.visibility === "private"} onClick={() => setShareOpen(true)}><Icon name="share" /></button></div>}
      </div>
    </div>
    {shareOpen && <ShareGameDialog gameId={world.id} title={world.title} onClose={() => setShareOpen(false)} />}
  </article>;
}

export function WorldGrid({ worlds, showAuthor = false }: { worlds: Game[]; showAuthor?: boolean }) {
  return <div className="world-grid">{worlds.map((world) => <WorldCard key={world.id} world={world} showAuthor={showAuthor} />)}</div>;
}

export function WorldGridSkeleton() {
  return <div className="world-grid" aria-label="Loading creations" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <div className="world-skeleton" key={i}><div /><span /><span /></div>)}</div>;
}
