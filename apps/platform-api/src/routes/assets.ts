import { createReadStream, existsSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { FastifyInstance } from "fastify";
import { releaseContentHeaders } from "@flumen/shared";
import { safeAssetKey } from "../asset-key.js";
import { env } from "../env.js";

let objectStorage: S3Client | undefined;

function storage() {
  objectStorage ??= new S3Client({
    region: "auto",
    endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
  });
  return objectStorage;
}

export function registerAssetRoutes(app: FastifyInstance) {
  app.get<{ Params: { "*": string } }>("/platform-assets/*", async (request, reply) => {
    const key = safeAssetKey(request.params["*"]);
    if (!key) return reply.code(404).send({ error: "asset_not_found" });

    if (env.releaseStorage === "r2") {
      const object = await storage().send(new GetObjectCommand({ Bucket: env.releaseBucket, Key: key })).catch(() => null);
      if (!object?.Body) return reply.code(404).send({ error: "asset_not_found" });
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
    return reply.send(createReadStream(path));
  });
}
