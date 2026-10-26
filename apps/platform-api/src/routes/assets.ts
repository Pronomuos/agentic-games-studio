import { isolatedAssetScope } from "../isolated-preview.js";
import { createReadStream, existsSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { FastifyInstance, FastifyReply } from "fastify";
import { releaseContentHeaders } from "@flumen/shared";
import { safeAssetKey, safeDraftPath } from "../asset-key.js";
import { readPreviewToken, readPrivateAsset, DraftError } from "../services/world-drafts.js";
import { byteRange } from "../byte-range.js";
import { env } from "../env.js";

let objectStorage: S3Client | undefined;

// A game can request hundreds of files at startup. Asset traffic has a separate,
// bounded budget per client instead of consuming the control API's 200/minute.
const assetConfig = { rateLimit: { max: 2000, timeWindow: "1 minute" } };

function storage() {
  objectStorage ??= new S3Client({
    region: "auto",
    endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
  });
  return objectStorage;
}

export function registerAssetRoutes(app: FastifyInstance, canReadPublicVersion?: (gameId: string, prefix: string) => Promise<boolean>) {
  app.get<{ Params: { "*": string }; Querystring: { token?: string } }>("/isolated-assets/*", { config: assetConfig }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store").header("Referrer-Policy", "no-referrer").header("X-Content-Type-Options", "nosniff");
    const scope = isolatedAssetScope(request.headers.host ?? "", env.gamePreviewDomain);
    if (!scope) return reply.code(404).send({ error: "not_found" });
    const prefix = scope.prefix;
    const suffix = safeDraftPath(request.params["*"] || "index.html");
    if (!suffix) return reply.code(404).send({ error: "not_found" });
    if (scope.kind === "published") {
      if (!await canReadPublicVersion?.(scope.gameId, prefix.slice(0, -1))) return reply.code(404).send({ error: "not_found" });
      return servePublicAsset(prefix + suffix, request.headers.range, reply);
    }
    const cookies = Object.fromEntries((request.headers.cookie ?? "").split(";").map(v => v.trim().split("=")).filter(parts => parts.length === 2));
    const grant = request.query.token ?? cookies["__Host-flumen_preview"];
    if (!grant || readPreviewToken(grant) !== prefix) return reply.code(404).send({ error: "not_found" });
    if (request.query.token) {
      const payload = JSON.parse(Buffer.from(grant.split(".")[0]!, "base64url").toString()) as { expires: number };
      reply.header("Set-Cookie", `__Host-flumen_preview=${grant}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.max(0, Math.floor((payload.expires - Date.now()) / 1000))}`);
      const target = new URL(request.url, "https://preview.invalid"); target.searchParams.delete("token");
      return reply.header("Cache-Control", "private, no-store").redirect(target.pathname.replace(/^\/isolated-assets/, "") + target.search);
    }
    try {
      const asset = await readPrivateAsset(prefix + suffix, request.headers.range);
      const headers = releaseContentHeaders(suffix);
      reply.type(asset.contentType ?? headers.contentType).header("Cache-Control", "private, no-store").header("Referrer-Policy", "no-referrer").header("Cross-Origin-Resource-Policy", "same-origin").header("Accept-Ranges", "bytes");
      if (asset.encoding ?? headers.contentEncoding) reply.header("Content-Encoding", asset.encoding ?? headers.contentEncoding!);
      if (asset.length !== undefined) reply.header("Content-Length", asset.length);
      if (asset.contentRange) reply.code(206).header("Content-Range", asset.contentRange);
      return reply.send(asset.body as Readable);
    } catch { return reply.code(404).send({ error: "not_found" }); }
  });

  app.get<{ Params: { token: string; "*": string } }>("/platform-assets/draft-preview/:token/*", { config: assetConfig }, async (request, reply) => {
    const prefix = readPreviewToken(request.params.token);
    const suffix = safeDraftPath(request.params["*"]);
    if (!prefix || !suffix) return reply.code(404).send({ error: "not_found" });
    try {
      const asset = await readPrivateAsset(prefix + suffix, request.headers.range);
      const headers = releaseContentHeaders(suffix);
      reply.type(asset.contentType ?? headers.contentType).header("Cache-Control", "private, no-store").header("Referrer-Policy", "no-referrer").header("Access-Control-Allow-Origin", "*").header("Accept-Ranges", "bytes");
      if (asset.encoding ?? headers.contentEncoding) reply.header("Content-Encoding", asset.encoding ?? headers.contentEncoding!);
      if (asset.length !== undefined) reply.header("Content-Length", asset.length);
      if (asset.contentRange) reply.code(206).header("Content-Range", asset.contentRange);
      return reply.send(asset.body as Readable);
    } catch (e) { return reply.code(e instanceof DraftError ? e.status : 404).send({ error: "not_found" }); }
  });
  app.get<{ Params: { "*": string } }>("/platform-assets/*", { config: assetConfig }, async (request, reply) => {
    const key = safeAssetKey(request.params["*"]);
    if (!key) return reply.code(404).send({ error: "asset_not_found" });

    return servePublicAsset(key, request.headers.range, reply);
  });
}

async function servePublicAsset(key: string, rangeHeader: string | undefined, reply: FastifyReply) {
    if (env.releaseStorage === "r2") {
      const object = await storage().send(new GetObjectCommand({ Bucket: env.releaseBucket, Key: key, ...(rangeHeader ? { Range: rangeHeader } : {}) })).catch(() => null);
      if (!object?.Body) return reply.code(404).send({ error: "asset_not_found" });
      if (object.ContentRange) reply.code(206).header("Content-Range", object.ContentRange);
      reply.header("Accept-Ranges", "bytes").header("Access-Control-Allow-Origin", "*");
      reply.type(object.ContentType ?? releaseContentHeaders(key).contentType);
      if (object.ContentEncoding) reply.header("Content-Encoding", object.ContentEncoding);
      if (object.ContentLength !== undefined) reply.header("Content-Length", object.ContentLength);
      reply.header("Cache-Control", key.startsWith("games/") || key.startsWith("releases/") ? "public, max-age=31536000, immutable" : "public, max-age=3600");
      return reply.send(object.Body as Readable);
    }

    const root = resolve(env.localReleasesRoot);
    const path = resolve(root, key);
    if (!path.startsWith(`${root}${sep}`) || !existsSync(path) || !statSync(path).isFile()) {
      return reply.code(404).send({ error: "asset_not_found" });
    }
    const headers = releaseContentHeaders(key);
    reply.type(headers.contentType);
    if (headers.contentEncoding) reply.header("Content-Encoding", headers.contentEncoding);
    reply.header("Cache-Control", key.startsWith("games/") || key.startsWith("releases/") ? "public, max-age=31536000, immutable" : "public, max-age=3600");
    const size = statSync(path).size;
    let range: ReturnType<typeof byteRange>;
    try { range = byteRange(rangeHeader, size); } catch { return reply.code(416).header("Content-Range", `bytes */${size}`).send(); }
    reply.header("Accept-Ranges", "bytes").header("Access-Control-Allow-Origin", "*");
    if (range) { reply.code(206).header("Content-Range", range.contentRange).header("Content-Length", range.end - range.start + 1); return reply.send(createReadStream(path, { start: range.start, end: range.end })); }
    reply.header("Content-Length", size);
    return reply.send(createReadStream(path));
}
