import { readdir, rm, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { processStorageDeletions, prunePrivacyData, type PlatformDb, PRIVACY_DAY_MS } from "@flumen/platform-db";
import { env } from "./env.js";
import { removeArtifactPrefix, storageClient } from "./storage.js";

export async function cleanupTemporaryDirectories(root = tmpdir(), now = Date.now()) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^flumen-(?:platform|mcp|preview)-[A-Za-z0-9]+$/.test(entry.name)) continue;
    const path = join(root, entry.name);
    const info = await stat(path).catch(() => null);
    if (info && now - info.mtimeMs > PRIVACY_DAY_MS) await rm(path, { recursive: true, force: true });
  }
}

// Only transient ZIP uploads; drafts, server bundles and releases have different lifecycles.
export async function cleanupAbandonedUploads(now = Date.now()) {
  const storage = storageClient();
  if (storage) {
    let cursor: string | undefined;
    do {
      const listed = await storage.send(new ListObjectsV2Command({ Bucket: env.uploadBucket, Prefix: "uploads/", ContinuationToken: cursor }));
      const objects = (listed.Contents ?? []).filter(o => o.Key && /^uploads\/game_[a-f0-9]+\/\d+\/(?:source|artifact)\.zip$/.test(o.Key) && o.LastModified && now - o.LastModified.getTime() > PRIVACY_DAY_MS).map(o => ({ Key: o.Key! }));
      if (objects.length) {
        const result = await storage.send(new DeleteObjectsCommand({ Bucket: env.uploadBucket, Delete: { Objects: objects } }));
        if (result.Errors?.length) throw new Error("upload_cleanup_failed");
      }
      cursor = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (cursor);
  } else {
    const entries = await readdir(env.localUploadsRoot, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; });
    for (const entry of entries) {
      if (!entry.isFile() || !/^game_[a-f0-9]+\.\d+\.(?:source|artifact)\.zip(?:\.[^.]+\.partial)?$/.test(entry.name)) continue;
      const path = join(env.localUploadsRoot, entry.name);
      const info = await stat(path).catch(() => null);
      if (info && now - info.mtimeMs > PRIVACY_DAY_MS) await unlink(path);
    }
  }
}

let running = false;
let lastSweep = 0;
export async function maintainPrivacy(db: PlatformDb, now = new Date()) {
  if (running) return;
  running = true;
  try {
    await processStorageDeletions(db, removeArtifactPrefix, now);
    if (now.getTime() - lastSweep >= 3_600_000) {
      await prunePrivacyData(db, now);
      await cleanupAbandonedUploads(now.getTime());
      await cleanupTemporaryDirectories(tmpdir(), now.getTime());
      lastSweep = now.getTime();
    }
  } finally { running = false; }
}
