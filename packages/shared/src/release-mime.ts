/** Metadata needed when a precompressed browser game is served without a build server. */
export function releaseContentHeaders(path: string): { contentType: string; contentEncoding?: string } {
  const lower = path.toLowerCase();
  const contentEncoding = lower.endsWith(".gz") ? "gzip" : lower.endsWith(".br") ? "br" : undefined;
  const original = contentEncoding ? lower.slice(0, lower.lastIndexOf(".")) : lower;
  const ext = original.slice(original.lastIndexOf("."));
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".wasm": "application/wasm",
    ".pck": "application/octet-stream", ".data": "application/octet-stream",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
    ".avif": "image/avif", ".ktx2": "image/ktx2",
    ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".ogg": "audio/ogg",
    ".wav": "audio/wav", ".mp4": "video/mp4", ".webm": "video/webm",
    ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
    ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
    ".bin": "application/octet-stream", ".unityweb": "application/octet-stream",
    ".txt": "text/plain; charset=utf-8",
  };
  return { contentType: types[ext] ?? "application/octet-stream", ...(contentEncoding ? { contentEncoding } : {}) };
}
