import { inspectProject } from "./inspect.js";
import { uploadArchiveFile } from "./upload.js";
import { createHash } from "node:crypto";
import { extname, resolve } from "node:path";
import { readFile, rm, stat } from "node:fs/promises";
import { packageArchiveFile, packageBuild, packageFromVirtualFiles, packageSourceDir, type VirtualFile } from "./archive.js";
import { apiUrl, requestJson, type GameMetadata } from "./client.js";
import { gamesUploadResourceUrl } from "./auth-config.js";

export type ProjectSettings = { framework?: string; installCommand?: string; buildCommand?: string; outputDirectory?: string; rootDirectory?: string };
export type PublishStatus = {
  gameId: string;
  status: "idle" | "uploading" | "processing" | "ready" | "failed";
  publicUrl: string | null;
  editorUrl: string;
  previewUrl?: string | null;
  previewExpiresAt?: string | null;
  draft: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  buildLog: string | null;
  readiness?: { artifact: string; automatedLaunchCheck: string };
  progress?: { phase: string; phaseStartedAt: string; timingsMs: Record<string, number>; buildPlan?: unknown } | null;
};

type PublishStartResponse = PublishStatus & {
  requestKey: string | null;
  generation: number;
  upload?: { url: string; method: "PUT"; contentType: string; direct: boolean; completePath?: string };
};

type PackagedArchive = {
  archive: string;
  temp: string | null;
  sha256: string;
  engine: "unity_web" | "godot_web" | "html5";
  fileCount: number;
  kind?: "source" | "static";
  materializedRoot?: string;
};

export type PublishGameInput = GameMetadata & {
  title: string;
  gameId?: string;
  buildDir?: string;
  sourceDir?: string;
  projectDir?: string;
  onProgress?: (status: PublishStatus) => void;
  archivePath?: string;
  files?: VirtualFile[];
  engine?: string;
  kind?: "source" | "static";
  projectSettings?: ProjectSettings;
  thumbnailPath?: string;
  thumbnailBase64?: string;
  visibility?: "public" | "unlisted";
};

function publishRequestKey(input: {
  gameId?: string;
  sha256: string;
  kind: "source" | "static";
  engine: string;
  visibility?: "public" | "unlisted";
  projectSettings?: ProjectSettings;
  title?: string;
  description?: string;
  category?: string;
  tags?: string[];
}) {
  return createHash("sha256").update(JSON.stringify({
    gameId: input.gameId ?? null,
    title: input.title ?? null,
    description: input.description ?? null,
    category: input.category ?? null,
    tags: input.tags ?? null,
    sha256: input.sha256,
    kind: input.kind,
    engine: input.engine,
    visibility: input.visibility ?? null,
    projectSettings: input.projectSettings ?? null,
  })).digest("hex");
}

function visibleStatus(status: PublishStartResponse): PublishStatus {
  const { requestKey: _requestKey, upload: _upload, ...visible } = status;
  return visible;
}

async function fetchPublishStatus(gameId: string) {
  const { resolveAuthToken } = await import("./auth-context.js");
  return requestJson<PublishStartResponse>(`/api/games-upload/games/${encodeURIComponent(gameId)}/publish`, {}, await resolveAuthToken());
}

export async function publishStatus(gameId: string): Promise<PublishStatus> {
  return visibleStatus(await fetchPublishStatus(gameId));
}

async function waitForPublish(gameId: string, requestKey: string, onProgress?: (status: PublishStatus) => void) {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    const result = await fetchPublishStatus(gameId);
    onProgress?.(visibleStatus(result));
    if (result.requestKey !== requestKey) {
      throw new Error("Publish was superseded by a newer publication for this game. Run the command again if these files should be current.");
    }
    if (result.status === "ready" || result.status === "failed") return result;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
  }
  throw new Error(`Processing continues on the server; do not upload again. Resume with: studio-publish games status ${gameId}. The latest status includes the current stage and build log.`);
}

async function publishThumbnailPayload(input: PublishGameInput) {
  if (input.thumbnailBase64) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(input.thumbnailBase64)
      ?? [null, "image/png", input.thumbnailBase64] as const;
    return {
      thumbnailContentType: match[1] ?? "image/png",
      thumbnailBase64: match[2] ?? input.thumbnailBase64,
    };
  }
  if (!input.thumbnailPath) return undefined;
  const bytes = await readFile(resolve(input.thumbnailPath));
  const extension = extname(input.thumbnailPath).toLowerCase();
  const contentType = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg"
    : extension === ".webp" ? "image/webp"
      : extension === ".png" ? "image/png"
        : null;
  if (!contentType) throw new Error("Thumbnail must be PNG, JPEG, or WebP");
  return { thumbnailContentType: contentType, thumbnailBase64: bytes.toString("base64") };
}

async function startPublish(input: PublishGameInput & {
  archive: string;
  sha256: string;
  kind: "source" | "static";
  engine: string;
  visibility?: "public" | "unlisted";
}) {
  const { resolveAuthToken } = await import("./auth-context.js");
  const token = await resolveAuthToken();
  const requestKey = publishRequestKey(input);
  const thumbnail = await publishThumbnailPayload(input);
  const archiveBytes = (await stat(input.archive)).size;
  const started = await requestJson<PublishStartResponse>("/api/games-upload/publish", {
    method: "POST",
    body: JSON.stringify({
      gameId: input.gameId,
      title: input.title,
      description: input.description,
      category: input.category,
      tags: input.tags,
      engine: input.engine,
      sha256: input.sha256,
      archiveBytes,
      kind: input.kind,
      projectSettings: input.projectSettings,
      requestKey,
      visibility: input.visibility,
      ...thumbnail,
    }),
  }, token);

  if (started.status === "ready" || started.status === "failed") return started;
  if (started.status === "processing") return waitForPublish(started.gameId, requestKey, input.onProgress);
  if (!started.upload) throw new Error("Flumen did not provide an upload URL. Retry the publish command.");

  const destination = new URL(started.upload.url, `${apiUrl}/`);
  const upload = await uploadArchiveFile(destination, input.archive, {
    "Content-Type": "application/zip",
    "Content-Length": String(archiveBytes),
    ...(started.upload.direct ? {} : { Authorization: `Bearer ${token}`, Resource: gamesUploadResourceUrl(), "X-Publish-Generation": String(started.generation) }),
  });

  if (started.upload.direct) {
    const completePath = `/api/games-upload/games/${encodeURIComponent(started.gameId)}/publish/complete`;
    if (started.upload.completePath === completePath) {
      await requestJson(completePath, { method: "POST", body: JSON.stringify({ generation: started.generation }) }, token);
    }
    return waitForPublish(started.gameId, requestKey, input.onProgress);
  }

  const afterUpload = await upload.json().catch(() => null) as PublishStartResponse | null;
  if (afterUpload?.status === "ready" || afterUpload?.status === "failed") return afterUpload;
  return waitForPublish(started.gameId, requestKey, input.onProgress);
}

async function packageInput(input: PublishGameInput): Promise<PackagedArchive> {
  if (input.projectDir) {
    const detected = await inspectProject(input.projectDir, input.kind);
    return detected.kind === "source" ? packageSourceDir(detected.directory) : { ...(await packageBuild(detected.directory)), kind: "static" };
  }
  if (input.files?.length) return packageFromVirtualFiles(input.files, input.kind);
  if (input.sourceDir) return packageSourceDir(input.sourceDir);
  if (input.archivePath) return packageArchiveFile(input.archivePath, input.kind);
  if (input.buildDir) return { ...(await packageBuild(input.buildDir)), kind: "static" };
  throw new Error("Provide buildDir, sourceDir, archivePath, or files.");
}

export async function uploadWorld(input: PublishGameInput): Promise<{ gameId: string; editorUrl: string; previewUrl: string | null; previewExpiresAt: string | null; progress: PublishStatus["progress"]; readiness?: PublishStatus["readiness"]; status: "draft" }> {
  if (typeof input.title !== "string" || !input.title.trim() || input.title.trim().length > 100) throw new Error("Provide a title with 1–100 characters. Ask the author to confirm the title before uploading.");
  if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 5000)) throw new Error("Description is optional and must be at most 5,000 characters.");
  const packaged = await packageInput(input);
  try {
    const result = await startPublish({
      ...input,
      title: input.title.trim(),
      archive: packaged.archive,
      sha256: packaged.sha256,
      kind: packaged.kind ?? "static",
      engine: input.engine ?? packaged.engine,
      visibility: input.visibility,
    });
    if (result.status !== "ready" || !result.editorUrl) {
      const code = result.errorCode ?? "publish_failed";
      const reason = result.errorMessage ?? "The game could not be built or validated.";
      const log = result.buildLog?.trim() ? `\nBuild log:\n${result.buildLog.trim()}` : "";
      throw new Error(`Publish failed (${code}): ${reason}${log}\nFix the reported issue, then run the same publish command again. The previously published game, if any, is still available.`);
    }
    if (input.thumbnailPath || input.thumbnailBase64) {
      const { updateGame } = await import("./client.js");
      await updateGame(result.gameId, { thumbnailPath: input.thumbnailPath, thumbnailBase64: input.thumbnailBase64 });
    }
    return { gameId: result.gameId, editorUrl: result.editorUrl, previewUrl: result.previewUrl ?? null, previewExpiresAt: result.previewExpiresAt ?? null, progress: result.progress ?? null, ...(result.readiness ? { readiness: result.readiness } : {}), status: "draft" };
  } finally {
    if (packaged.temp) await rm(packaged.temp, { recursive: true, force: true });
    if (packaged.materializedRoot) await rm(packaged.materializedRoot, { recursive: true, force: true });
  }
}

/** Compatibility name: uploading never publishes the world. */
export const publishGame = uploadWorld;
