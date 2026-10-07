import type { CSSProperties } from "react";

const GRADIENTS = ["#673de6,#ff4fa7", "#107f7a,#65dda6", "#ee6c2f,#ffd041", "#3359c9,#54caff", "#7e3a98,#fbafdc"];

export function gameCardGradient(gameId: string) {
  return GRADIENTS[gameId.charCodeAt(gameId.length - 1) % GRADIENTS.length];
}

/** @deprecated Use GameCoverPlaceholder for cards without a thumbnail. */
export function gameCardGradientStyle(gameId: string): CSSProperties {
  const gradient = gameCardGradient(gameId);
  return { background: `linear-gradient(135deg, ${gradient})` };
}

export function gameThumbnailCoverStyle(thumbnailUrl: string, dim = "shorts") {
  const overlay = dim === "wide" ? "#1116,#111a" : "#1115,#111d";
  return {
    backgroundImage: `linear-gradient(${overlay}),url(${thumbnailUrl})`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  } satisfies CSSProperties;
}
