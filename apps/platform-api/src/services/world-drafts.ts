import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { CopyObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq, sql } from "drizzle-orm";
import { games, type PlatformDb, type WorldDraft } from "@flumen/platform-db";
import { byteRange } from "../byte-range.js";
import { env } from "../env.js";

export class DraftError extends Error { constructor(public code: string, public status = 409) { super(code); } }
let client: S3Client;
const storage = () => client ??= new S3Client({ region: "auto", endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey } });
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

export function previewToken(prefix: string) {
  const value = Buffer.from(JSON.stringify({ prefix, expires: (Math.floor(Date.now() / (30 * 60_000)) + 2) * 30 * 60_000 })).toString("base64url");
  return `${value}.${createHmac("sha256", env.authSecret).update(value).digest("base64url")}`;
}
export function readPreviewToken(token: string) {
  try {
    const [value, signature] = token.split(".");
    const expected = createHmac("sha256", env.authSecret).update(value!).digest();
    const actual = Buffer.from(signature!, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const data = JSON.parse(Buffer.from(value!, "base64url").toString()) as { prefix: string; expires: number };
    if (data.expires < Date.now() || !/^drafts\/game_[a-f0-9]+\//.test(data.prefix)) return null;
    return data.prefix;
  } catch { return null; }
}
export function privateAssetUrl(key: string) {
  const slash = key.lastIndexOf("/");
  return `${env.playBaseUrl.replace(/\/$/, "")}/draft-preview/${previewToken(key.slice(0, slash + 1))}/${key.slice(slash + 1)}`;
}
export function draftDto(game: typeof games.$inferSelect) {
  const d = game.draftRevision!;
  return { gameId: game.id, ...d, video: d.video ? { ...d.video, url: privateAssetUrl(d.video.key) } : null,
    coverUrl: d.coverKey ? privateAssetUrl(d.coverKey) : game.thumbnailUrl,
    previewIsolated: ![new URL(env.webPublicUrl).origin, new URL(env.apiPublicUrl).origin].includes(new URL(env.playBaseUrl).origin),
    previewUrl: d.artifactPrefix ? privateAssetUrl(`${d.artifactPrefix}/index.html`) : null,
    buildStatus: game.publishStatus, buildError: game.publishErrorMessage,
    editorUrl: editorUrl(game.id), updatedAt: game.updatedAt, isUpdate: Boolean(game.publishedAt) };
}
export async function storeDraftMedia(id: string, path: string, extension: string, contentType: string) {
  const key = `drafts/${id}/media/${randomUUID()}.${extension}`;
  if (env.releaseStorage === "r2") await storage().send(new PutObjectCommand({ Bucket: env.uploadBucket, Key: key, Body: createReadStream(path), ContentType: contentType, CacheControl: "private, no-store" }));
  else { const target = join(env.localUploadsRoot, key); await mkdir(join(target, ".."), { recursive: true }); await cp(path, target); }
  return key;
}
export async function readPrivateAsset(key: string, range?: string) {
  if (env.releaseStorage === "r2") {
    const object = await storage().send(new GetObjectCommand({ Bucket: env.uploadBucket, Key: key, ...(range ? { Range: range } : {}) }));
    return { body: object.Body, length: object.ContentLength, contentType: object.ContentType, contentRange: object.ContentRange, encoding: object.ContentEncoding };
  }
  const file = join(env.localUploadsRoot, key); const info = await stat(file);
  let requested: ReturnType<typeof byteRange>;
  try { requested = byteRange(range, info.size); } catch { throw new DraftError("invalid_range", 416); }
  const start = requested?.start ?? 0, end = requested?.end ?? info.size - 1;
  return { body: createReadStream(file, { start, end }), length: end - start + 1, contentType: undefined, contentRange: range ? `bytes ${start}-${end}/${info.size}` : undefined, encoding: undefined };
}

/** Copy only immutable private revision files. Public pointers change later in a DB transaction. */
export async function promoteDraft(id: string, d: WorldDraft) {
  if (!d.artifactPrefix || !d.video) throw new DraftError("draft_incomplete");
  const targetPrefix = `games/${id}/${d.generation}`;
  const copy = async (source: string, target: string) => {
    if (env.releaseStorage === "r2") await storage().send(new CopyObjectCommand({ Bucket: env.releaseBucket, CopySource: `${env.uploadBucket}/${source.split("/").map(encodeURIComponent).join("/")}`, Key: target, CacheControl: "public, max-age=31536000, immutable", MetadataDirective: "COPY" }));
    else { await mkdir(join(env.localReleasesRoot, target, ".."), { recursive: true }); await cp(join(env.localUploadsRoot, source), join(env.localReleasesRoot, target)); }
  };
  if (env.releaseStorage === "r2") {
    let cursor: string | undefined;
    do { const listed = await storage().send(new ListObjectsV2Command({ Bucket: env.uploadBucket, Prefix: `${d.artifactPrefix}/`, ContinuationToken: cursor }));
      for (const o of listed.Contents ?? []) if (o.Key) await copy(o.Key, `${targetPrefix}/${o.Key.slice(d.artifactPrefix.length + 1)}`);
      cursor = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (cursor);
  } else { await mkdir(join(env.localReleasesRoot, targetPrefix, ".."), { recursive: true }); await cp(join(env.localUploadsRoot, d.artifactPrefix), join(env.localReleasesRoot, targetPrefix), { recursive: true }); }
  const videoKey = `previews/${id}/${d.generation}-${d.version}.${d.video.contentType === "video/webm" ? "webm" : "mp4"}`;
  await copy(d.video.key, videoKey);
  let coverKey: string | null = null;
  if (d.coverKey) { coverKey = `thumbnails/${id}/${d.generation}-${d.version}.${d.coverKey.split(".").pop()}`; await copy(d.coverKey, coverKey); }
  const base = env.playBaseUrl.replace(/\/$/, "");
  return { artifactPrefix: targetPrefix, artifactUrl: `${base}/${targetPrefix}/index.html`, previewVideoUrl: `${base}/${videoKey}`, ...(coverKey ? { thumbnailUrl: `${base}/${coverKey}` } : {}) };
}
