import type { CSSProperties } from "react";

export function GameCoverPlaceholder({
  title,
  className = "",
  variant = "landscape",
  style,
  showTitle = false,
}: {
  gameId?: string;
  title: string;
  category?: string;
  className?: string;
  variant?: "landscape" | "portrait" | "square";
  style?: CSSProperties;
  showTitle?: boolean;
}) {
  const titleVisible = showTitle;

  return (
    <div
      className={["game-cover-ph", `game-cover-ph--${variant}`, className].filter(Boolean).join(" ")}
      style={style}
      aria-hidden
    >
      <span className="game-cover-ph-mark" aria-hidden="true">
        <span className="game-cover-ph-play">▶</span>
      </span>
      {titleVisible && <p className="game-cover-ph-title">{title}</p>}
    </div>
  );
}
