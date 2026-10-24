/** A single project wrapper, as used by GitHub ZIP downloads. Never guess among projects. */
export function creatorArchivePrefix(paths: string[]) {
  const files = paths.filter(path => !path.endsWith("/"));
  const folder = files[0]?.split("/")[0];
  if (!folder || !files.every(path => path.startsWith(`${folder}/`))) return "";
  const prefix = `${folder}/`;
  return ["index.html", "package.json", "flumen.json"].some(marker => files.includes(prefix + marker)) ? prefix : "";
}

export function detectDeployKind(paths: string[], explicit?: "source" | "static") {
  if (explicit) return explicit;
  const prefix = creatorArchivePrefix(paths);
  const normalized = paths.map((path) => path.slice(prefix.length).replace(/^\/+/, ""));
  if (normalized.includes("package.json") || normalized.includes("flumen.json")) return "source";
  if (normalized.includes("index.html")) return "static";
  throw new Error("Could not detect deploy kind: include package.json or flumen.json (source), or index.html (static), or pass artifact explicitly");
}
