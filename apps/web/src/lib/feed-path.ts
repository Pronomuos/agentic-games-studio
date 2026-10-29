/** Client route to open a game in the clip feed (same as Explore grid). */
export function feedGamePath(gameId: string, tab = "new") {
  const params = new URLSearchParams();
  if (tab !== "trending") params.set("tab", tab);
  params.set("game", gameId);
  return `/play?${params.toString()}`;
}

export function feedGameShareUrl(gameId: string, origin = window.location.origin) {
  return `${origin}/share/${encodeURIComponent(gameId)}`;
}
