export function detectDeployKind(paths: string[], explicit?: "source" | "static") {
  if (explicit) return explicit;
  const normalized = paths.map((path) => path.replace(/^\/+/, ""));
  if (normalized.includes("package.json") || normalized.includes("flumen.json")) return "source";
  if (normalized.includes("index.html")) return "static";
  throw new Error("Could not detect deploy kind: include package.json or flumen.json (source), or index.html (static), or pass artifact explicitly");
}

