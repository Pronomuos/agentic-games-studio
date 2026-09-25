/** Game builds are embedded in the miniapp iframe (cross-origin). */
export function isEmbeddableReleasePath(url: string): boolean {
  const path = url.split("?")[0] ?? url;
  return path.startsWith("/static/releases/");
}
