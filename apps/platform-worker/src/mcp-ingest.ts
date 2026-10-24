import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { and, eq, sql } from "drizzle-orm";
import { games, mcpIngestJobs, type PlatformDb } from "@flumen/platform-db";
import { createPublishService, downloadFile, inspectPublishArchive, writeVirtualArchive } from "@flumen/platform-publish";
import { env } from "./env.js";
import { storageClient } from "./storage.js";
import { publishUploadKey, localPublishUploadPath } from "./deploy.js";
import { enqueueArtifactCleanup } from "./cleanup.js";

function thumbnailType(bytes: Buffer) {
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  throw new Error("invalid_thumbnail_type");
}

export async function processMcpIngest(db: PlatformDb, ingestId: string, enqueuePublish: (gameId: string, generation: number) => Promise<void>, download = downloadFile) {
  const job = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.id, ingestId) });
  if (!job || job.state !== "pending") return;
  const generationWhere = and(eq(games.id, job.gameId), eq(games.ownerId, job.userId), eq(games.publishGeneration, job.generation), eq(games.publishStatus, "uploading"));
  const current = await db.query.games.findFirst({ where: generationWhere });
  if (!current) {
    await db.update(mcpIngestJobs).set({ state: "superseded", input: null, updatedAt: new Date() }).where(eq(mcpIngestJobs.id, job.id));
    return;
  }
  const temp = await mkdtemp(join(tmpdir(), "flumen-mcp-"));
  const archive = join(temp, "archive.zip");
  const service = createPublishService({ ...env, webPublicUrl: "" }, enqueuePublish, enqueueArtifactCleanup);
  let uploadedKind: "static" | "source" | undefined;
  let committed = false;
  try {
    if (!job.input || job.expiresAt.getTime() < Date.now()) throw new Error("input_expired");
    const input = job.input;
    if (input.archive) await download(input.archive.download_url, archive, env.maxArchiveBytes);
    else if (input.files) await writeVirtualArchive(input.files, archive);
    else throw new Error("missing_input");
    if ((await stat(archive)).size > env.maxArchiveBytes) throw new Error("file_too_large");
    const inspected = await inspectPublishArchive(archive, input.kind, env.maxFiles, env.maxExtractedBytes);
    let thumbnailUrl: string | undefined;
    let draftCoverKey: string | undefined;
    if (input.thumbnail) {
      const thumbnail = join(temp, "thumbnail");
      await download(input.thumbnail.download_url, thumbnail, 10 * 1024 * 1024);
      const bytes = await readFile(thumbnail);
      const contentType = thumbnailType(bytes);
      if (current.uploadToDraft) {
        draftCoverKey = `drafts/${job.gameId}/media/${randomUUID()}.${contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1]}`;
        const storage = storageClient();
        if (storage) await storage.send(new PutObjectCommand({ Bucket: env.uploadBucket, Key: draftCoverKey, Body: bytes, ContentLength: bytes.length, ContentType: contentType, CacheControl: "private, no-store" }));
        else { const target = join(env.localUploadsRoot, draftCoverKey); await mkdir(join(target, ".."), { recursive: true }); await writeFile(target, bytes); }
      } else thumbnailUrl = await service.storeGameThumbnail(job.gameId, bytes, contentType);
    }
    // Avoid uploading a large object if a more recent request already won.
    if (!await db.query.games.findFirst({ where: generationWhere })) throw new Error("publication_superseded");
    const storage = storageClient();
    uploadedKind = inspected.kind;
    if (storage) {
      await storage.send(new PutObjectCommand({ Bucket: env.uploadBucket, Key: publishUploadKey(job.gameId, job.generation, inspected.kind),
        Body: createReadStream(archive), ContentLength: (await stat(archive)).size, ContentType: "application/zip" }));
    } else {
      await mkdir(env.localUploadsRoot, { recursive: true });
      const target = localPublishUploadPath(job.gameId, job.generation, inspected.kind);
      const partial = `${target}.${job.id}.partial`;
      try { await pipeline(createReadStream(archive), createWriteStream(partial)); await rename(partial, target); }
      finally { await unlink(partial).catch(() => undefined); }
    }
    committed = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${job.gameId}))`);
      const fresh = await tx.query.games.findFirst({ where: generationWhere });
      const [updated] = await tx.update(games).set({ publishKind: inspected.kind, publishEngine: input.engine ?? inspected.engine,
        ...(fresh?.uploadToDraft && fresh.draftRevision ? { draftRevision: { ...fresh.draftRevision, engine: input.engine ?? inspected.engine, ...(draftCoverKey ? { coverKey: draftCoverKey } : {}) } } : {}),
        publishSha256: inspected.sha256, ...(thumbnailUrl ? { thumbnailUrl } : {}), publishUpdatedAt: new Date(), updatedAt: new Date(),
      }).where(generationWhere).returning();
      await tx.update(mcpIngestJobs).set({ state: updated ? "done" : "superseded", input: null, updatedAt: new Date() }).where(eq(mcpIngestJobs.id, job.id));
      return Boolean(updated);
    });
    if (committed) await service.startPublishAfterUpload(db, job.gameId, job.generation);
  } catch (error) {
    // Error messages must never contain signed URLs or network exception details.
    const code = error instanceof Error && /^[a-z_]{1,80}$/.test(error.message) ? error.message : "ingest_failed";
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${job.gameId}))`);
      const active = await tx.query.games.findFirst({ where: generationWhere });
      if (!committed && active) await tx.update(games).set({ publishStatus: "failed", publishErrorCode: code,
        publishErrorMessage: code, publishUpdatedAt: new Date(), updatedAt: new Date() }).where(generationWhere);
      await tx.update(mcpIngestJobs).set({ state: committed ? "done" : active ? "failed" : "superseded", input: null, updatedAt: new Date() }).where(eq(mcpIngestJobs.id, job.id));
    });
  } finally {
    if (uploadedKind && !committed) {
      const storage = storageClient();
      if (storage) await storage.send(new DeleteObjectCommand({ Bucket: env.uploadBucket, Key: publishUploadKey(job.gameId, job.generation, uploadedKind) })).catch(() => undefined);
      else await unlink(localPublishUploadPath(job.gameId, job.generation, uploadedKind)).catch(() => undefined);
    }
    await rm(temp, { recursive: true, force: true });
  }
}

export async function reconcileMcpIngest(db: PlatformDb, enqueue: (ingestId: string) => Promise<void>) {
  const pending = await db.query.mcpIngestJobs.findMany({ where: eq(mcpIngestJobs.state, "pending"), limit: 100, orderBy: [mcpIngestJobs.createdAt] });
  for (const job of pending) await enqueue(job.id);
}
