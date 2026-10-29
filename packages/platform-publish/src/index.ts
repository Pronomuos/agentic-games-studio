import { createObjectStorageClient, usesObjectStorage, readUploadArchiveHead } from "./object-storage.js";
export { createObjectStorageClient, objectStorageOptions, usesObjectStorage, assertObjectStorageConfigured, readUploadArchiveHead, legacyObjectStorageClient } from "./object-storage.js";
import { mkdirSync } from "node:fs";
import { stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { and, desc, eq, sql } from "drizzle-orm";
import { advancePublishAfterUpload, authUsers, games, profiles, users, mcpIngestJobs, type McpPublishInput, type GamesUploadProjectSettings, type PlatformDb } from "@flumen/platform-db";
import { digest, id, normalizeTags, slugify } from "./ids.js";
import { gameArtifactPrefix, shouldReuseActivePublish } from "./publish-state.js";
import { previewLink } from "./preview.js";
import { checkPreviewHttp } from "./preview-check.js";
import { gameDto, publishFields } from "./games.js";

export type PublishConfig = {
  releaseStorage: string; r2AccountId: string; r2AccessKeyId: string; r2SecretAccessKey: string;
  legacyR2UploadBucket?: string;
  gcsAccessKeyId?: string; gcsSecretAccessKey?: string;
  uploadBucket: string; releaseBucket: string; localUploadsRoot: string; localReleasesRoot: string;
  playBaseUrl: string; webPublicUrl: string; authSecret?: string; gamePreviewDomain?: string;
};
export type PublishStartBody = {
  ingestInput?: McpPublishInput;
  mcpDirectUpload?: boolean;
  archiveBytes?: number;
  saveAsDraft?: boolean;
  gameId?: string;
  title?: string;
  description?: string;
  category?: string;
  tags?: string[];
  engine?: string;
  sha256?: string;
  kind?: string;
  projectSettings?: GamesUploadProjectSettings;
  requestKey?: string;
  visibility?: string;
  thumbnailContentType?: string;
  thumbnailBase64?: string;
};


export function createPublishService(env: PublishConfig, enqueuePublish: (gameId: string, generation: number) => Promise<void>, enqueueArtifactCleanup: (prefix: string) => Promise<void>) {
  const ENGINES = ["threejs", "unity_web", "godot_web", "html5"] as const;

  let objectStorage: S3Client | undefined;
  function storage() {
    objectStorage ??= createObjectStorageClient(env);
    return objectStorage;
  }

  function uploadKey(gameId: string, generation: number, kind: "source" | "static") {
    return `uploads/${gameId}/${generation}/${kind === "source" ? "source" : "artifact"}.zip`;
  }

  function localUploadPath(gameId: string, generation: number, kind: "source" | "static") {
    return join(env.localUploadsRoot, `${gameId}.${generation}.${kind === "source" ? "source" : "artifact"}.zip`);
  }

  async function removeSupersededUpload(gameId: string, generation: number, kind: "source" | "static") {
    if (usesObjectStorage(env.releaseStorage)) {
      await storage().send(new DeleteObjectCommand({ Bucket: env.uploadBucket, Key: uploadKey(gameId, generation, kind) }));
    } else {
      await unlink(localUploadPath(gameId, generation, kind)).catch(() => undefined);
    }
  }

  function publicUrl(game: typeof games.$inferSelect) {
    return game.artifactUrl ? `${env.webPublicUrl.replace(/\/$/, "")}/worlds/${game.id}/${game.slug}` : null;
  }

  function publishDto(game: typeof games.$inferSelect) {
    const publish = publishFields(game);
    const draft = game.uploadToDraft && !game.draftRevision?.published;
    return {
      gameId: game.id,
      publicUrl: draft ? null : publicUrl(game),
      editorUrl: `${env.webPublicUrl.replace(/\/$/, "")}/workspace/worlds/${encodeURIComponent(game.id)}/draft`,
      draft,
      ...publish,
      readiness: { artifact: publish.status === "ready" ? "ready" : publish.status === "failed" ? "failed" : "pending", automatedLaunchCheck: "not_run" },
      previewUrl: null as string | null,
      previewExpiresAt: null as string | null,
      ...(draft && publish.status === "ready" && game.draftRevision?.artifactPrefix && env.authSecret
        ? previewLink(`${game.draftRevision.artifactPrefix}/`, env.playBaseUrl, env.authSecret, undefined, env.gamePreviewDomain) : {}),
    };
  }

  function parsePublishThumbnail(body: PublishStartBody) {
    const raw = body.thumbnailBase64?.trim();
    if (!raw) return null;
    const dataUrl = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(raw);
    const contentType = (dataUrl?.[1] ?? body.thumbnailContentType?.trim() ?? "image/png").toLowerCase();
    const encoded = (dataUrl?.[2] ?? raw).replace(/\s/g, "");
    if (!/^image\/(?:png|jpeg|webp)$/.test(contentType)) return { error: "invalid_thumbnail_type" as const };
    let bytes: Buffer;
    try {
      bytes = Buffer.from(encoded, "base64");
    } catch {
      return { error: "invalid_thumbnail" as const };
    }
    if (bytes.length === 0 || bytes.length > 10 * 1024 * 1024) return { error: "invalid_thumbnail" as const };
    return { bytes, contentType };
  }

  async function storeGameThumbnail(gameId: string, bytes: Buffer, contentType: string) {
    const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
    const key = `thumbnails/${gameId}/${digest(bytes.toString("base64"))}.${extension}`;
    let url: string;
    if (usesObjectStorage(env.releaseStorage)) {
      await storage().send(new PutObjectCommand({ Bucket: env.releaseBucket, Key: key, Body: bytes, ContentType: contentType }));
      url = `${env.playBaseUrl.replace(/\/$/, "")}/${key}`;
    } else {
      const target = join(env.localReleasesRoot, key);
      mkdirSync(join(target, ".."), { recursive: true });
      await import("node:fs/promises").then(({ writeFile }) => writeFile(target, bytes));
      url = `${env.playBaseUrl.replace(/\/$/, "")}/${key}`;
    }
    return url;
  }

  function metadataCreationKey(deviceId: string, body: Pick<PublishStartBody, "title" | "description" | "category" | "tags">) {
    const title = body.title?.trim().slice(0, 100);
    if (!title) return null;
    const fingerprint = digest(JSON.stringify({
      title,
      description: body.description?.trim().slice(0, 10_000) ?? "",
      category: body.category?.trim().slice(0, 40) || "other",
      tags: normalizeTags(body.tags),
    }));
    return `device:${deviceId}:meta:${fingerprint}`;
  }

  async function resolvePublishGame(db: PlatformDb, deviceUserId: string, deviceId: string, body: PublishStartBody) {
    if (body.gameId) {
      return db.query.games.findFirst({ where: and(eq(games.id, body.gameId), eq(games.ownerId, deviceUserId)) });
    }
    const creationKey = metadataCreationKey(deviceId, body);
    if (!creationKey) return null;
    const title = body.title!.trim().slice(0, 100);
    const [created] = await db.insert(games).values({
      id: id("game"),
      ownerId: deviceUserId,
      creationKey,
      title,
      slug: slugify(title),
      description: body.description?.trim().slice(0, 10_000) ?? "",
      category: body.category?.trim().slice(0, 40) || "other",
      tags: normalizeTags(body.tags),
    }).onConflictDoNothing({ target: games.creationKey }).returning();
    return created ?? await db.query.games.findFirst({ where: eq(games.creationKey, creationKey) }) ?? null;
  }

  async function startPublishAfterUpload(db: PlatformDb, gameId: string, generation: number) {
    const updated = await advancePublishAfterUpload(db, gameId, generation);
    if (!updated) return null;
    await enqueuePublish(gameId, generation);
    return updated;
  }

  async function completeUpload(db: PlatformDb, ownerId: string, gameId: string, generation: number, maxBytes: number) {
    const owned = () => db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, ownerId)) });
    const current = await owned();
    if (!current) return { error: "game_not_found" as const };
    if (current.publishGeneration !== generation) return { error: "publish_superseded" as const };
    if (current.publishStatus !== "uploading") return { game: current };
    if (!current.publishKind || !current.publishSha256) return { error: "upload_not_ready" as const };
    let size: number | undefined;
    try {
      size = usesObjectStorage(env.releaseStorage)
        ? (await readUploadArchiveHead(env, storage(), uploadKey(gameId, generation, current.publishKind))).head.ContentLength
        : (await stat(localUploadPath(gameId, generation, current.publishKind))).size;
    } catch { return { error: "upload_not_ready" as const }; }
    if (!size || size > maxBytes) return { error: "upload_not_ready" as const };
    const updated = await startPublishAfterUpload(db, gameId, generation);
    if (updated) return { game: updated };
    const fresh = await owned();
    return fresh?.publishGeneration === generation ? { game: fresh } : { error: "publish_superseded" as const };
  }

  async function startPublishForGame(
    db: PlatformDb,
    gameId: string,
    deviceUserId: string,
    body: PublishStartBody,
  ) {
    const kind = body.kind === "source" ? "source" : "static";
    const engine = body.engine;
    const sha256 = body.sha256;
    const requestKey = body.requestKey?.trim().slice(0, 128);
    const visibility = body.visibility === "unlisted" ? "unlisted" : "public";
    if (body.archiveBytes !== undefined && (!Number.isSafeInteger(body.archiveBytes) || body.archiveBytes <= 0)) return { error: "invalid_input" as const };
    if (!engine || !ENGINES.includes(engine as typeof ENGINES[number]) || (!body.ingestInput && !/^[a-f0-9]{64}$/.test(sha256 ?? "")) || !requestKey) {
      return { error: "invalid_input" as const };
    }
    const selection = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gameId}))`);
      const current = await tx.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, deviceUserId)) });
      if (!current) return null;
      if (current.uploadToDraft === Boolean(body.saveAsDraft) && (!body.saveAsDraft || !current.draftRevision?.published) && shouldReuseActivePublish(current, requestKey)) return { game: current, superseded: null };
      if (body.ingestInput || body.mcpDirectUpload) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mcp-user:${deviceUserId}`}))`);
        const count = await tx.select({ count: sql<number>`count(*)::integer` }).from(mcpIngestJobs).where(and(eq(mcpIngestJobs.userId, deviceUserId), sql`${mcpIngestJobs.createdAt} > now() - interval '1 hour'`));
        if (count[0]!.count >= 10) throw new Error("publish_rate_limit");
      }
      const title = body.title?.trim().slice(0, 100);
      const generation = current.publishGeneration + 1;
      const previousDraft = current.draftRevision;
      const draft = body.saveAsDraft ? {
        version: (previousDraft?.version ?? 0) + 1, generation,
        title: title ?? (previousDraft && !previousDraft.published ? previousDraft.title : current.title),
        description: body.description ?? (previousDraft && !previousDraft.published ? previousDraft.description : current.description),
        category: body.category !== undefined ? body.category.trim() || "other" : previousDraft && !previousDraft.published ? previousDraft.category ?? current.category : current.category,
        tags: body.tags !== undefined ? normalizeTags(body.tags) : previousDraft && !previousDraft.published ? previousDraft.tags ?? current.tags : current.tags,
        visibility: body.visibility === "public" || body.visibility === "unlisted" ? body.visibility : previousDraft && !previousDraft.published ? previousDraft.visibility : current.publishedAt && current.visibility === "public" ? "public" as const : "unlisted" as const,
        engine: engine as typeof ENGINES[number], artifactPrefix: null,
        video: previousDraft?.video ?? null, coverKey: previousDraft?.coverKey ?? null, published: false,
      } : current.draftRevision;
      const [updated] = await tx.update(games).set({
        uploadToDraft: Boolean(body.saveAsDraft), draftRevision: draft,
        ...(!body.saveAsDraft ? {
        ...(title ? { title, slug: slugify(title) } : {}),
        ...(body.description !== undefined ? { description: body.description.trim().slice(0, 10_000) } : {}),
        ...(body.category !== undefined ? { category: body.category.trim().slice(0, 40) || "other" } : {}),
        ...(body.tags !== undefined ? { tags: normalizeTags(body.tags) } : {}),
        } : {}),
        publishGeneration: generation,
        publishStatus: "uploading",
        publishKind: kind,
        publishEngine: engine as typeof ENGINES[number],
        publishVisibility: visibility,
        publishSha256: sha256 ?? null,
        publishSettings: body.projectSettings ?? null,
        publishRequestKey: requestKey,
        publishErrorCode: null,
        publishErrorMessage: null,
        publishBuildLog: null,
        publishProgress: null,
        publishStartedAt: new Date(),
        publishUpdatedAt: new Date(),
        updatedAt: new Date(),
      }).where(eq(games.id, current.id)).returning();
      if (body.ingestInput || body.mcpDirectUpload) {
        await tx.insert(mcpIngestJobs).values({
          id: id("ingest"), gameId, generation: updated!.publishGeneration,
          userId: deviceUserId, input: body.ingestInput ?? null,
          // Direct transfers need no ingest worker. Retain a metadata-only
          // receipt so they share the same per-user publication rate limit.
          state: body.ingestInput ? "pending" : "done",
          expiresAt: new Date(Date.now() + 60 * 60_000),
        });
      }
      return { game: updated!, superseded: current.publishGeneration > 0 && current.publishKind ? { generation: current.publishGeneration, kind: current.publishKind } : null };
    });
    if (!selection) return { error: "game_not_found" as const };
    const selected = selection.game;
    if (selection.superseded) {
      void removeSupersededUpload(selected.id, selection.superseded.generation, selection.superseded.kind).catch(() => undefined);
      const supersededPrefix = gameArtifactPrefix(selected.id, selection.superseded.generation);
      if (supersededPrefix !== selected.artifactPrefix) {
        void enqueueArtifactCleanup(supersededPrefix).catch(() => undefined);
      }
    }
    const uploadUrl = !body.ingestInput && usesObjectStorage(env.releaseStorage) && selected.publishStatus === "uploading"
      ? await getSignedUrl(
        storage() as unknown as Parameters<typeof getSignedUrl>[0],
        new PutObjectCommand({ Bucket: env.uploadBucket, Key: uploadKey(selected.id, selected.publishGeneration, selected.publishKind!), ContentType: "application/zip",
          ...(body.archiveBytes !== undefined ? { ContentLength: body.archiveBytes } : {}),
        }) as unknown as Parameters<typeof getSignedUrl>[1],
        { expiresIn: 900 },
      )
      : null;
    return {
      game: selected,
      upload: !body.ingestInput && selected.publishStatus === "uploading"
        ? usesObjectStorage(env.releaseStorage)
          ? { method: "PUT" as const, url: uploadUrl, contentType: "application/zip", direct: true, completePath: `/api/games-upload/games/${selected.id}/publish/complete` }
          : { method: "PUT" as const, url: `/api/games-upload/games/${selected.id}/publish/archive`, contentType: "application/zip", direct: false }
        : undefined,
    };
  }


  async function getAccount(db: PlatformDb, userId: string) {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user) return null;
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, userId) });
    const authUser = await db.query.authUsers.findFirst({ where: eq(authUsers.id, user.authUserId) });
    return { userId, handle: profile?.handle ?? "", displayName: profile?.displayName ?? "", email: authUser?.email ?? "" };
  }
  async function listGames(db: PlatformDb, userId: string, query?: string) {
    const rows = await db.query.games.findMany({ where: eq(games.ownerId, userId), orderBy: [desc(games.updatedAt)] });
    const search = query?.trim().toLowerCase();
    return rows.filter(game => !search || game.id.toLowerCase().includes(search) || game.title.toLowerCase().includes(search)).map(gameDto);
  }
  async function getPublishStatus(db: PlatformDb, userId: string, gameId: string) {
    const game = await db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, userId)) });
    return game ? publishDto(game) : null;
  }

  async function checkGamePreview(db: PlatformDb, userId: string, gameId: string, paths?: string[]) {
    const status = await getPublishStatus(db, userId, gameId);
    if (!status) throw new Error("game_not_found");
    if (!status.previewUrl || status.status !== "ready") throw new Error("preview_not_ready");
    return { gameId, ...await checkPreviewHttp(status.previewUrl, paths) };
  }
  return { getAccount, listGames, getPublishStatus, checkGamePreview, resolvePublishGame, startPublishForGame, startPublishAfterUpload, completeUpload, storeGameThumbnail, parsePublishThumbnail, publishDto, localUploadPath };
}
export * from "./games.js";
export * from "./publish-state.js";
export * from "./archive.js";
export * from "./download.js";

export * from "./preview.js";
export * from "./preview-check.js";
