import type { CSSProperties } from "react";
import { Icon } from "./Icon";

export function GameCoverPlaceholder({
  title,
  className = "",
  variant = "landscape",
  style,
  showTitle = false,
  gameId = "",
}: {
  gameId?: string;
  title: string;
  className?: string;
  variant?: "landscape" | "portrait" | "square";
  style?: CSSProperties;
  showTitle?: boolean;
}) {
  const titleVisible = showTitle;
  const kind = /garden|tree|leaf|nature|plant/i.test(`${gameId} ${title}`) ? "leaf" : /orbit|motion|space|planet/i.test(`${gameId} ${title}`) ? "orbit" : "cube";

  return (
    <div
      className={["game-cover-ph", `game-cover-ph--${variant}`, `game-cover-ph--${kind}`, className].filter(Boolean).join(" ")}
      style={style}
      aria-hidden
    >
      <span className="game-cover-ph-mark" aria-hidden="true">
        <Icon name={kind} />
      </span>
      {variant !== "square" && <span className="game-cover-ph-caption">No cover yet</span>}
      {titleVisible && <p className="game-cover-ph-title">{title}</p>}
    </div>
  );
}
