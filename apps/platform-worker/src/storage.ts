import { cpSync, createReadStream, mkdirSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { releaseContentHeaders } from "@flumen/shared";
import { env } from "./env.js";

let client: S3Client | null | undefined;
export function storageClient() {
  if (client !== undefined) return client;
  client = env.releaseStorage === "r2" ? new S3Client({
    region: "auto",
    endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
  }) : null;
  return client;
}

function files(root: string, dir = root): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(root, path) : [path];
  });
}

export function gameArtifactPrefix(gameId: string, generation: number) {
  return `games/${gameId}/${generation}`;
}

export async function uploadGameArtifact(root: string, gameId: string, generation: number, draft = false) {
  const base = env.playBaseUrl.replace(/\/$/, "");
  const prefix = draft ? `drafts/${gameId}/${generation}/build` : gameArtifactPrefix(gameId, generation);
  const objectStorage = storageClient();
  if (!objectStorage) {
    const destination = join(draft ? env.localUploadsRoot : env.localReleasesRoot, prefix);
    mkdirSync(destination, { recursive: true });
    cpSync(root, destination, { recursive: true });
    return { artifactUrl: `${base}/${prefix}/index.html`, artifactPrefix: prefix };
  }
  for (const path of files(root)) {
    const relative = path.slice(root.length + 1).replaceAll("\\", "/");
    const headers = releaseContentHeaders(path);
    await objectStorage.send(new PutObjectCommand({
      Bucket: draft ? env.uploadBucket : env.releaseBucket,
      Key: `${prefix}/${relative}`,
      Body: createReadStream(path),
      ContentType: headers.contentType,
      ...(headers.contentEncoding ? { ContentEncoding: headers.contentEncoding } : {}),
      CacheControl: draft ? "private, no-store" : "public, max-age=31536000, immutable",
    }));
  }
  return { artifactUrl: `${base}/${prefix}/index.html`, artifactPrefix: prefix };
}

export function validArtifactPrefix(prefix: string) {
  return /^runtime\/game_[a-f0-9]+\/srv_game_[a-f0-9]+_\d+$/.test(prefix)
    || /^games\/game_[a-f0-9]+\/\d+$/.test(prefix)
    || /^drafts\/game_[a-f0-9]+(?:\/\d+\/build)?$/.test(prefix)
    || /^previews\/game_[a-f0-9]+$/.test(prefix)
    || /^thumbnails\/game_[a-f0-9]+$/.test(prefix)
    || /^uploads\/game_[a-f0-9]+$/.test(prefix)
    || /^releases\/rel_[a-zA-Z0-9_-]+$/.test(prefix);
}

function cleanupBucket(prefix: string) {
  return (prefix.startsWith("uploads/") || prefix.startsWith("drafts/") || prefix.startsWith("runtime/")) ? env.uploadBucket : env.releaseBucket;
}

function localCleanupRoot(prefix: string) {
  return (prefix.startsWith("uploads/") || prefix.startsWith("drafts/")) ? env.localUploadsRoot : env.localReleasesRoot;
}

export async function removeArtifactPrefix(prefix: string | null | undefined) {
  if (!prefix || !validArtifactPrefix(prefix)) return;
  const objectStorage = storageClient();
  if (!objectStorage) {
    if (prefix.startsWith("uploads/")) {
      const gameId = prefix.slice("uploads/".length);
      let names: string[];
      try {
        names = readdirSync(env.localUploadsRoot);
      } catch {
        return;
      }
      await Promise.all(names.filter((name) => name.startsWith(`${gameId}.`)).map((name) => rm(join(env.localUploadsRoot, name), { force: true })));
      return;
    }
    await rm(join(localCleanupRoot(prefix), prefix), { recursive: true, force: true });
    return;
  }
  const bucket = cleanupBucket(prefix);
  let continuationToken: string | undefined;
  do {
    const listed = await objectStorage.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: `${prefix}/`,
      ContinuationToken: continuationToken,
    }));
    const objects = (listed.Contents ?? []).flatMap((item) => item.Key ? [{ Key: item.Key }] : []);
    if (objects.length) await objectStorage.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }));
    continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (continuationToken);
}
