export function safeAssetKey(raw: string) {
  let key: string;
  try {
    key = decodeURIComponent(raw).replaceAll("\\", "/").replace(/^\/+/, "");
  } catch {
    return null;
  }
  if (!/^(?:games|releases|thumbnails|previews)\//.test(key) || key.split("/").some((part) => !part || part === "." || part === "..")) {
    return null;
  }
  return key;
}

/** Relative path inside a signed draft scope. Decode once and reject traversal. */
export function safeDraftPath(raw: string) {
  try {
    const path = decodeURIComponent(raw);
    if (!path || path.includes("\\") || path.includes("\0") || path.split("/").some(p => !p || p === "." || p === ".." || p.includes("%"))) return null;
    return path;
  } catch { return null; }
}
