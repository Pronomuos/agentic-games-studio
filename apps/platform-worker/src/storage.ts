import { createObjectStorageClient, usesObjectStorage, legacyObjectStorageClient } from "@flumen/platform-publish";
import { cpSync, createReadStream, mkdirSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { releaseContentHeaders } from "@flumen/shared";
import { env } from "./env.js";

let client: S3Client | null | undefined;
export function storageClient() {
  if (client !== undefined) return client;
  client = usesObjectStorage(env.releaseStorage) ? createObjectStorageClient(env) : null;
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

export function artifactUploadPrefix(gameId: string, generation: number, draft = false) {
  return draft ? `drafts/${gameId}/${generation}/build` : gameArtifactPrefix(gameId, generation);
}

export async function uploadArtifactDirectory(root: string, prefix: string, bucket: string, objectStorage: Pick<S3Client, "send">) {
  const started = Date.now();
  const paths = files(root);
  let next = 0;
  let bytes = 0;
  let failure: { error: unknown } | undefined;
  async function uploadNext() {
    while (!failure) {
      const path = paths[next++];
      if (!path) return;
      const relative = path.slice(root.length + 1).replaceAll("\\", "/");
      const headers = releaseContentHeaders(path);
      const body = createReadStream(path);
      try {
        const size = statSync(path).size;
        await objectStorage.send(new PutObjectCommand({
          Bucket: bucket,
          Key: `${prefix}/${relative}`,
          Body: body,
          ContentLength: size,
          ContentType: headers.contentType,
          ...(headers.contentEncoding ? { ContentEncoding: headers.contentEncoding } : {}),
          CacheControl: env.releaseStorage === "gcs" && headers.contentEncoding ? "private, no-store, no-transform" : "private, no-store",
        }));
        bytes += size;
      } catch (error) {
        failure ??= { error };
      } finally {
        body.destroy();
      }
    }
  }
  // Drain every started request before reporting failure, so cleanup cannot race
  // a late successful PUT and leave orphaned objects behind.
  await Promise.all(Array.from({ length: Math.min(8, paths.length) }, () => uploadNext()));
  if (failure) throw failure.error;
  return { files: paths.length, bytes, durationMs: Date.now() - started, concurrency: Math.min(8, paths.length) };
}

export async function uploadGameArtifact(root: string, gameId: string, generation: number, draft = false) {
  const base = env.playBaseUrl.replace(/\/$/, "");
  const prefix = artifactUploadPrefix(gameId, generation, draft);
  const objectStorage = storageClient();
  if (!objectStorage) {
    const destination = join(draft ? env.localUploadsRoot : env.localReleasesRoot, prefix);
    mkdirSync(destination, { recursive: true });
    cpSync(root, destination, { recursive: true });
    return { artifactUrl: `${base}/${prefix}/index.html`, artifactPrefix: prefix };
  }
  const uploadMetrics = await uploadArtifactDirectory(root, prefix, draft ? env.uploadBucket : env.releaseBucket, objectStorage);
  return { artifactUrl: `${base}/${prefix}/index.html`, artifactPrefix: prefix, uploadMetrics };
}

export function validArtifactPrefix(prefix: string) {
  return /^runtime\/game_[a-f0-9]+(?:\/srv_game_[a-f0-9]+_\d+)?$/.test(prefix)
    || /^games\/game_[a-f0-9]+(?:\/\d+)?$/.test(prefix)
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
  return (prefix.startsWith("uploads/") || prefix.startsWith("drafts/") || prefix.startsWith("runtime/")) ? env.localUploadsRoot : env.localReleasesRoot;
}

export async function removeArtifactPrefix(prefix: string | null | undefined) {
  if (!prefix) return;
  if (!validArtifactPrefix(prefix)) throw new Error("invalid_cleanup_prefix");
  const objectStorage = storageClient();
  if (!objectStorage) {
    if (prefix.startsWith("uploads/")) {
      const gameId = prefix.slice("uploads/".length);
      let names: string[];
      try {
        names = readdirSync(env.localUploadsRoot);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      await Promise.all(names.filter((name) => name.startsWith(`${gameId}.`)).map((name) => rm(join(env.localUploadsRoot, name), { force: true })));
      return;
    }
    await rm(join(localCleanupRoot(prefix), prefix), { recursive: true, force: true });
    return;
  }
  const stores = [{ client: objectStorage, bucket: cleanupBucket(prefix) }];
  const legacy = legacyObjectStorageClient(env);
  const legacyBucket = /^(uploads|drafts|runtime)\//.test(prefix) ? env.legacyR2UploadBucket : env.legacyR2ReleaseBucket;
  if (legacy && legacyBucket) stores.push({ client: legacy, bucket: legacyBucket });
  // Owner-requested erasure must cover the retained R2 rollback copy too.
  for (const store of stores) {
  let continuationToken: string | undefined;
  do {
    const listed = await store.client.send(new ListObjectsV2Command({
      Bucket: store.bucket,
      Prefix: `${prefix}/`,
      ContinuationToken: continuationToken,
    }));
    const objects = (listed.Contents ?? []).flatMap((item) => item.Key ? [{ Key: item.Key }] : []);
    if (objects.length) {
      const deleted = await store.client.send(new DeleteObjectsCommand({ Bucket: store.bucket, Delete: { Objects: objects } }));
      if (deleted.Errors?.length) throw new Error("storage_delete_incomplete");
    }
    continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (continuationToken);
  }
}
