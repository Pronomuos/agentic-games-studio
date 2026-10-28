/** Shared by origin and edge. Public/private releases never share a browser origin. */
export function isolatedAssetScope(host: string, suffix: string) {
  if (!suffix) return null;
  const canonical = host.toLowerCase().replace(/:\d+$/, "");
  const ending = `.${suffix.toLowerCase()}`;
  if (!canonical.endsWith(ending)) return null;
  const match = /^([gp])-([a-f0-9]{1,40})-([1-9][0-9]{0,9})$/.exec(canonical.slice(0, -ending.length));
  if (!match) return null;
  const gameId = `game_${match[2]}`;
  return match[1] === "g" ? { kind: "draft" as const, gameId, prefix: `drafts/${gameId}/${match[3]}/build/` }
    : { kind: "published" as const, gameId, prefix: `games/${gameId}/${match[3]}/` };
}

export function safeDraftPath(raw: string) {
  try {
    const path = decodeURIComponent(raw);
    if (!path || path.includes("\\") || path.includes("\0") || path.split("/").some(p => !p || p === "." || p === ".." || p.includes("%"))) return null;
    return path;
  } catch { return null; }
}

export type GameEdgeAccess = { kind: "asset"; key: string; bucket: "uploads" | "releases"; private: boolean }
  | { kind: "redirect"; location: string; cookie: string };
