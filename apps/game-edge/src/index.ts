import { byteRange, isolatedAssetScope, safeDraftPath, releaseContentHeaders, type GameEdgeAccess } from "@flumen/shared/browser";

export interface Env {
  GAME_DOMAIN: string;
  CONTROL_ORIGIN: string;
  GAME_EDGE_TOKEN: string;
  UPLOADS: R2Bucket;
  RELEASES: R2Bucket;
}
const CSP = "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; script-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; style-src 'self' https: data: blob: 'unsafe-inline'; font-src 'self' https: data: blob:; connect-src *; img-src * data: blob:; media-src * blob:; frame-ancestors https://games.flumen.tech";
const CACHE_OBJECT_LIMIT = 8 * 1024 * 1024, CACHE_COPY_BUDGET = 32 * 1024 * 1024;
const failure = (status: number) => new Response(status === 404 ? "Not found" : "Temporarily unavailable", {
  status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", ...(status === 503 ? { "Retry-After": "2" } : {}) },
});
function clientResponse(body: BodyInit | null, headers: Headers, status: number, isPrivate: boolean, cache: string) {
  headers.set("Cache-Control", isPrivate ? "private, no-store" : "public, max-age=31536000, immutable");
  headers.set("Referrer-Policy", "no-referrer"); headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  headers.set("Content-Security-Policy", CSP); headers.set("X-Flumen-Edge-Cache", cache);
  if (isPrivate) headers.set("Cross-Origin-Resource-Policy", "same-origin");
  else headers.set("Access-Control-Allow-Origin", "*");
  return new Response(body, { headers, status, encodeBody: headers.has("Content-Encoding") ? "manual" : "automatic" });
}

export function createGameEdgeHandler(dependencies: { fetcher?: typeof fetch; cache?: Pick<Cache, "match" | "put"> } = {}) {
  let pendingCacheBytes = 0;
  return async (request: Request, env: Env, ctx: ExecutionContext): Promise<Response> => {
    if (request.method !== "GET" && request.method !== "HEAD") return failure(405);
    const url = new URL(request.url), scope = isolatedAssetScope(url.host, env.GAME_DOMAIN);
    const suffix = safeDraftPath(url.pathname.slice(1) || "index.html");
    if (url.protocol !== "https:" || url.port || !scope || !suffix) return failure(404);
    if (env.CONTROL_ORIGIN !== "https://games.flumen.tech" || !env.GAME_EDGE_TOKEN || env.GAME_EDGE_TOKEN.length < 32) return failure(503);
    const fetcher: typeof fetch = dependencies.fetcher ?? ((input, init) => fetch(input, init));
    let resolved: GameEdgeAccess | undefined;
    // Never fall back to cached authorization or cached bytes after a control-plane failure.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetcher(env.CONTROL_ORIGIN + "/api/internal/game-edge/resolve", {
          method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000),
          headers: { Authorization: `Bearer ${env.GAME_EDGE_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ url: request.url, cookie: request.headers.get("cookie") ?? "" }),
        });
        if (response.status === 404 || response.status === 400) return failure(404);
        if (!response.ok) { await response.body?.cancel(); if (attempt === 1) return failure(503); continue; }
        resolved = await response.json<GameEdgeAccess>(); break;
      } catch { if (attempt === 1) return failure(503); }
    }
    if (resolved?.kind === "redirect") {
      if (!resolved.location.startsWith("/") || resolved.location.startsWith("//") || /[\r\n]/.test(resolved.location) || !resolved.cookie.startsWith("__Host-flumen_preview=")) return failure(503);
      const headers = new Headers({ Location: resolved.location, "Set-Cookie": resolved.cookie });
      return clientResponse(null, headers, 302, true, "bypass");
    }
    const isPrivate = scope.kind === "draft", bucket = isPrivate ? env.UPLOADS : env.RELEASES;
    if (resolved?.kind !== "asset" || resolved.key !== scope.prefix + suffix || resolved.private !== isPrivate || resolved.bucket !== (isPrivate ? "uploads" : "releases")) return failure(503);
    const range = request.method === "GET" ? request.headers.get("range") : null;
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return new Response(null, { status: 416, headers: { "Cache-Control": "private, no-store" } });
    const cache = dependencies.cache ?? caches.default;
    // This key never contains cookies, signed URLs or caller-controlled query parameters.
    const key = new URL(url.origin + "/__flumen_edge_cache__/" + resolved.bucket + "/" + resolved.key);
    const cacheRequest = new Request(key, { headers: range ? { Range: range } : {} });
    const cached = await cache.match(cacheRequest).catch(() => undefined);
    if (cached) {
      if (request.method === "HEAD") await cached.body?.cancel();
      return clientResponse(request.method === "HEAD" ? null : cached.body, new Headers(cached.headers), cached.status, isPrivate, "hit");
    }
    try {
      if (request.method === "HEAD") {
        const object = await bucket.head(resolved.key);
        if (!object) return failure(404);
        const headers = new Headers(); object.writeHttpMetadata(headers);
        const mime = releaseContentHeaders(resolved.key);
        if (!headers.has("Content-Type")) headers.set("Content-Type", mime.contentType);
        if (!headers.has("Content-Encoding") && mime.contentEncoding) headers.set("Content-Encoding", mime.contentEncoding);
        headers.set("Content-Length", String(object.size)); headers.set("ETag", object.httpEtag); headers.set("Accept-Ranges", "bytes");
        return clientResponse(null, headers, 200, isPrivate, "bypass");
      }
      let requested: ReturnType<typeof byteRange> = null;
      if (range) {
        const metadata = await bucket.head(resolved.key);
        if (!metadata) return failure(404);
        try { requested = byteRange(range, metadata.size); }
        catch { return new Response(null, { status: 416, headers: { "Cache-Control": "private, no-store", "Content-Range": `bytes */${metadata.size}` } }); }
      }
      const object = await bucket.get(resolved.key, requested ? { range: { offset: requested.start, length: requested.end - requested.start + 1 } } : undefined);
      if (!object) return failure(404);
      const headers = new Headers(); object.writeHttpMetadata(headers);
      const mime = releaseContentHeaders(resolved.key);
      if (!headers.has("Content-Type")) headers.set("Content-Type", mime.contentType);
      if (!headers.has("Content-Encoding") && mime.contentEncoding) headers.set("Content-Encoding", mime.contentEncoding);
      headers.set("ETag", object.httpEtag); headers.set("Accept-Ranges", "bytes");
      let status = 200;
      if (requested) {
        headers.set("Content-Range", requested.contentRange);
        headers.set("Content-Length", String(requested.end - requested.start + 1)); status = 206;
      } else headers.set("Content-Length", String(object.size));
      // The retained response is private to Cache API; every read above requires fresh authorization.
      headers.set("Cache-Control", "public, max-age=600");
      const response = new Response(object.body, { status, headers, encodeBody: headers.has("Content-Encoding") ? "manual" : "automatic" });
      const cacheable = status === 200 && !range && object.size <= CACHE_OBJECT_LIMIT && pendingCacheBytes + object.size <= CACHE_COPY_BUDGET;
      if (cacheable) {
        pendingCacheBytes += object.size;
        const copy = response.clone();
        ctx.waitUntil(Promise.resolve().then(() => cache.put(new Request(key), copy)).catch(() => { void copy.body?.cancel().catch(() => {}); }).finally(() => { pendingCacheBytes -= object.size; }));
      }
      return clientResponse(response.body, new Headers(response.headers), status, isPrivate, cacheable ? "miss" : "bypass");
    } catch { return failure(503); }
  };
}

export default { fetch: createGameEdgeHandler() } satisfies ExportedHandler<Env>;
