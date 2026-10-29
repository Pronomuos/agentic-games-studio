import { createObjectStorageClient, usesObjectStorage } from "@flumen/platform-publish";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { CopyObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { activateRuntimeVersion, creatorFollows, games, notifications, runtimeLock, runtimeVersions, type PlatformDb, type WorldDraft } from "@flumen/platform-db";
import { signPreviewToken, verifyPreviewToken, previewExpiry, previewLink } from "@flumen/platform-publish";
import { byteRange } from "../byte-range.js";
import { releaseContentHeaders } from "@flumen/shared";
import { env } from "../env.js";
import { readStoredAsset } from "./asset-storage.js";
import { id, slugify } from "../ids.js";

export class DraftError extends Error { constructor(public code: string, public status = 409) { super(code); } }
let client: S3Client;
const storage = () => client ??= createObjectStorageClient(env);
export const editorUrl = (id: string) => `${env.webPublicUrl.replace(/\/$/, "")}/workspace/worlds/${encodeURIComponent(id)}/draft`;

export async function changeDraft(db: PlatformDb, ownerId: string, id: string, version: number, change: (draft: WorldDraft) => WorldDraft) {
  if (!Number.isSafeInteger(version) || version < 1) throw new DraftError("invalid_version", 400);
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
    const game = await tx.query.games.findFirst({ where: and(eq(games.id, id), eq(games.ownerId, ownerId)) });
    if (!game?.draftRevision) throw new DraftError("not_found", 404);
    if (game.draftRevision.version !== version) throw new DraftError("draft_conflict");
    if (game.draftRevision.published) throw new DraftError("draft_already_published");
    const next = change(structuredClone(game.draftRevision));
    const [row] = await tx.update(games).set({ draftRevision: { ...next, version: version + 1 }, updatedAt: new Date() }).where(eq(games.id, id)).returning();
    return row!;
  });
}

export function previewToken(prefix: string, now = Date.now()) { return signPreviewToken(prefix, env.authSecret, now); }
export function readPreviewToken(token: string) { return verifyPreviewToken(token, env.authSecret); }
export function privateAssetUrl(key: string, now = Date.now()) {
  const slash = key.lastIndexOf("/");
  if (key.endsWith("/index.html") && env.gamePreviewDomain) return previewLink(key.slice(0, slash + 1), env.playBaseUrl, env.authSecret, now, env.gamePreviewDomain).previewUrl;
  return `${env.playBaseUrl.replace(/\/$/, "")}/draft-preview/${previewToken(key.slice(0, slash + 1), now)}/${key.slice(slash + 1)}`;
}
export function draftDto(game: typeof games.$inferSelect) {
  const d = game.draftRevision!;
  const now = Date.now();
  const previewUrl = d.artifactPrefix ? privateAssetUrl(`${d.artifactPrefix}/index.html`, now) : null;
  return { gameId: game.id, ...d, video: d.video ? { ...d.video, url: privateAssetUrl(d.video.key, now) } : null,
    coverUrl: d.coverKey ? privateAssetUrl(d.coverKey, now) : game.thumbnailUrl,
    previewIsolated: Boolean(previewUrl && ![new URL(env.webPublicUrl).origin, new URL(env.apiPublicUrl).origin].includes(new URL(previewUrl).origin)),
    previewUrl,
    previewExpiresAt: d.artifactPrefix ? new Date(previewExpiry(now)).toISOString() : null,
    buildStatus: game.publishStatus, buildError: game.publishErrorMessage,
    editorUrl: editorUrl(game.id), updatedAt: game.updatedAt, isUpdate: Boolean(game.publishedAt) };
}
export async function storeDraftMedia(id: string, path: string, extension: string, contentType: string) {
  const key = `drafts/${id}/media/${randomUUID()}.${extension}`;
  if (usesObjectStorage(env.releaseStorage)) await storage().send(new PutObjectCommand({ Bucket: env.uploadBucket, Key: key, Body: createReadStream(path), ContentType: contentType, CacheControl: "private, no-store" }));
  else { const target = join(env.localUploadsRoot, key); await mkdir(join(target, ".."), { recursive: true }); await cp(path, target); }
  return key;
}
export async function readPrivateAsset(key: string, range?: string) {
  if (usesObjectStorage(env.releaseStorage)) {
    return readStoredAsset(env.uploadBucket, key, range);
  }
  const file = join(env.localUploadsRoot, key); const info = await stat(file);
  let requested: ReturnType<typeof byteRange>;
  try { requested = byteRange(range, info.size); } catch { throw new DraftError("invalid_range", 416); }
  const start = requested?.start ?? 0, end = requested?.end ?? info.size - 1;
  return { cache: "bypass", body: createReadStream(file, { start, end }), length: end - start + 1, contentType: undefined, contentRange: range ? `bytes ${start}-${end}/${info.size}` : undefined, encoding: undefined };
}

/** Copy only immutable private revision files. Public pointers change later in a DB transaction. */
export async function promoteDraft(id: string, d: WorldDraft) {
  if (!d.artifactPrefix) throw new DraftError("draft_incomplete");
  const targetPrefix = `games/${id}/${d.generation}`;
  const copy = async (source: string, target: string) => {
    if (usesObjectStorage(env.releaseStorage)) {
      const headers = releaseContentHeaders(target);
      await storage().send(new CopyObjectCommand({ Bucket: env.releaseBucket, CopySource: `${env.uploadBucket}/${source.split("/").map(encodeURIComponent).join("/")}`, Key: target, CacheControl: env.releaseStorage === "gcs" && headers.contentEncoding ? "private, no-store, no-transform" : "private, no-store", MetadataDirective: "REPLACE", ContentType: headers.contentType, ...(headers.contentEncoding ? { ContentEncoding: headers.contentEncoding } : {}) }));
    }
    else { await mkdir(join(env.localReleasesRoot, target, ".."), { recursive: true }); await cp(join(env.localUploadsRoot, source), join(env.localReleasesRoot, target)); }
  };
  if (usesObjectStorage(env.releaseStorage)) {
    let cursor: string | undefined;
    do { const listed = await storage().send(new ListObjectsV2Command({ Bucket: env.uploadBucket, Prefix: `${d.artifactPrefix}/`, ContinuationToken: cursor }));
      for (const o of listed.Contents ?? []) if (o.Key) await copy(o.Key, `${targetPrefix}/${o.Key.slice(d.artifactPrefix.length + 1)}`);
      cursor = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (cursor);
  } else { await mkdir(join(env.localReleasesRoot, targetPrefix, ".."), { recursive: true }); await cp(join(env.localUploadsRoot, d.artifactPrefix), join(env.localReleasesRoot, targetPrefix), { recursive: true }); }
  let videoKey: string | null = null;
  if (d.video) {
    videoKey = `previews/${id}/${d.generation}-${d.version}.${d.video.contentType === "video/webm" ? "webm" : "mp4"}`;
    await copy(d.video.key, videoKey);
  }
  let coverKey: string | null = null;
  if (d.coverKey) { coverKey = `thumbnails/${id}/${d.generation}-${d.version}.${d.coverKey.split(".").pop()}`; await copy(d.coverKey, coverKey); }
  const base = env.playBaseUrl.replace(/\/$/, "");
  return { artifactPrefix: targetPrefix, artifactUrl: `${base}/${targetPrefix}/index.html`, previewVideoUrl: videoKey ? `${base}/${videoKey}` : null, ...(coverKey ? { thumbnailUrl: `${base}/${coverKey}` } : {}) };
}

/** All publication transports commit only the exact reviewed revision. */
export async function publishReviewedDraft(db: PlatformDb, userId: string, gameId: string, version: number) {
  if (!Number.isSafeInteger(version) || version < 1) throw new DraftError("invalid_version", 400);
  return db.transaction(async tx => {
      await runtimeLock(tx);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gameId}))`);
      const game = await tx.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, userId)) });
      if (!game?.draftRevision) throw new DraftError("not_found", 404);
      const d = game.draftRevision;
      if (d.version !== version || d.generation !== game.publishGeneration) throw new DraftError("draft_conflict");
      const publicUrl = `${env.webPublicUrl}/worlds/${game.id}/${slugify(d.title)}`;
      if (d.published) return { gameId: game.id, publicUrl };
      if (game.publishStatus !== "ready" || !d.artifactPrefix || !d.title.trim()) throw new DraftError("draft_incomplete");
      if (!["public", "unlisted"].includes(d.visibility)) throw new DraftError("invalid_input", 400);
      if (d.title.length > 100 || d.description.length > 5000) throw new DraftError("invalid_input", 400);
      const promoted = await promoteDraft(game.id, d);
      const runtimeId = `srv_${game.id}_${d.generation}`;
      const runtime = await tx.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, runtimeId) });
      if (runtime) {
        await tx.update(runtimeVersions).set({ artifactUrl: promoted.artifactUrl, artifactPrefix: promoted.artifactPrefix }).where(eq(runtimeVersions.id, runtimeId));
        await activateRuntimeVersion(tx, game.id, runtimeId);
      }
      await tx.update(games).set({ ...promoted, title: d.title.trim(), slug: slugify(d.title), description: d.description.trim(), ...(d.category !== undefined ? { category: d.category } : {}), ...(d.tags !== undefined ? { tags: d.tags } : {}), engine: d.engine, visibility: d.visibility, publishedAt: game.publishedAt ?? new Date(), draftRevision: { ...d, published: true }, updatedAt: new Date() }).where(eq(games.id, game.id));
      if (game.visibility !== "public" && d.visibility === "public") {
        const followers = await tx.select().from(creatorFollows).where(eq(creatorFollows.creatorId, userId));
        for (const follower of followers) await tx.insert(notifications).values({ id: id("ntf"), userId: follower.followerId, actorUserId: userId, gameId: game.id, type: "creator_published", dedupeKey: `published:${game.id}:${d.generation}:${follower.followerId}` }).onConflictDoNothing();
      }
      return { gameId: game.id, publicUrl };
  });
}

/** Validate before changing the revision, preserving existing media on failure. */
export async function storeValidatedDraftMedia(db: PlatformDb, userId: string, gameId: string, version: number, media: "video" | "cover", path: string, type: string, name: string) {
  const game = await db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, userId)) });
  if (!game?.draftRevision) throw new DraftError("not_found", 404);
  if (game.draftRevision.version !== version || game.draftRevision.published) throw new DraftError("draft_conflict");
  const size = (await stat(path)).size;
  if (!size || size > (media === "video" ? 100 : 10) * 1024 * 1024) throw new DraftError("invalid_media", 400);
  if (!(media === "video" ? ["video/mp4", "video/webm"] : ["image/png", "image/jpeg", "image/webp"]).includes(type)) throw new DraftError("invalid_media_type", 400);
  const { stdout } = await promisify(execFile)("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", path], { timeout: 15000, maxBuffer: 1024 * 1024 });
  const probe = JSON.parse(stdout) as { format: { duration?: string; format_name: string }; streams: { codec_type: string; codec_name: string }[] };
  const video = probe.streams.find(s => s.codec_type === "video"); const duration = Number(probe.format.duration);
  if (media === "video" && (!video || !Number.isFinite(duration) || duration <= 0 || duration > 60 || (type === "video/mp4" ? video.codec_name !== "h264" || !probe.format.format_name.includes("mp4") : !["vp8", "vp9", "av1"].includes(video.codec_name) || !probe.format.format_name.includes("webm")))) throw new DraftError("invalid_video", 400);
  const coverCodec = { "image/png": "png", "image/jpeg": "mjpeg", "image/webp": "webp" }[type];
  if (media === "cover" && (!video || video.codec_name !== coverCodec)) throw new DraftError("invalid_cover", 400);
  const key = await storeDraftMedia(gameId, path, type === "image/jpeg" ? "jpg" : type.split("/")[1]!, type);
  return changeDraft(db, userId, gameId, version, d => ({ ...d, ...(media === "video" ? { video: { key, contentType: type, duration, name: name.slice(0, 120) } } : { coverKey: key }) }));
}
