import { useState } from "react";
import { Icon } from "../Icon";
import { ShareGameDialog } from "../ShareGameDialog";
import type { Game } from "../../types";

export function ShareCreationButton({ world, className = "" }: { world: Game; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={`world-icon-button ${className}`} aria-label={`Share ${world.title}`} disabled={world.visibility === "private"} onClick={() => setOpen(true)}><Icon name="share" /></button>
    {open && <ShareGameDialog gameId={world.id} title={world.title} onClose={() => setOpen(false)} />}
  </>;
}
