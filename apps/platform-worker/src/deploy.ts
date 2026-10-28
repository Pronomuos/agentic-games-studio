import { readUploadArchiveHead } from "@flumen/platform-publish";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { mkdtemp, readFile, readdir, rename, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { and, eq, inArray, sql } from "drizzle-orm";
import yauzl from "yauzl";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { downloadArchive, ArchiveDownloadError } from "./archive-download.js";
import { creatorArchivePrefix, staticOutputDirectory, forbiddenCreatorArtifactSegment } from "@flumen/shared";
import { creatorFollows, games, notifications, type PlatformDb } from "@flumen/platform-db";
import { activateRuntime, cleanupRuntimeHistory, injectRuntimeClient, prepareRuntime, versionId, type ServerBundle } from "./runtime.js";
import { runtimeServices, runtimeVersions, runtimeLock } from "@flumen/platform-db";
import { buildSourceArchive, SourceBuildError, truncateBuildLog } from "./build.js";
import { enqueueArtifactCleanup } from "./cleanup.js";
import { env } from "./env.js";
import { artifactUploadPrefix, storageClient, uploadGameArtifact } from "./storage.js";

class InvalidArtifact extends Error { constructor(readonly code: string, message: string) { super(message); } }

export function publishUploadKey(gameId: string, generation: number, kind: "source" | "static") {
  return `uploads/${gameId}/${generation}/${kind === "source" ? "source" : "artifact"}.zip`;
}

export function localPublishUploadPath(gameId: string, generation: number, kind: "source" | "static") {
  return join(env.localUploadsRoot, `${gameId}.${generation}.${kind === "source" ? "source" : "artifact"}.zip`);
}

async function archiveToFile(key: string, localPath: string, destination: string, onEvent: Parameters<typeof downloadArchive>[4]["onEvent"]) {
  const client = storageClient();
  if (!client) {
    if (!existsSync(localPath)) throw new Error("uploaded_archive_missing");
    await pipeline(createReadStream(localPath), createWriteStream(destination));
    return;
  }
  const source = await readUploadArchiveHead(env, client, key);
  await downloadArchive(source.client, source.bucket, key, destination, { maxBytes: env.maxArchiveBytes, idleTimeoutMs: env.archiveDownloadIdleMs, timeoutMs: env.archiveDownloadTimeoutMs, onEvent });
}

async function removeUpload(key: string, localPath: string) {
  const client = storageClient();
  if (client) await client.send(new DeleteObjectCommand({ Bucket: env.uploadBucket, Key: key }));
  else await unlink(localPath).catch(() => undefined);
}

function safeTarget(name: string, root: string) {
  if (!name || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[a-z]:/i.test(name)) throw new InvalidArtifact("forbidden_path", `Unsafe path: ${name.slice(0, 120)}`);
  const parts = name.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === ".." || forbiddenCreatorArtifactSegment(part))) throw new InvalidArtifact("forbidden_path", `Forbidden path: ${name.slice(0, 120)}`);
  const target = resolve(root, name);
  if (!target.startsWith(`${resolve(root)}${sep}`)) throw new InvalidArtifact("forbidden_path", `Unsafe path: ${name.slice(0, 120)}`);
  return target;
}

export async function extractArchive(archive: string, root: string, options?: { requireIndex?: boolean }) {
  const files: string[] = [];
  let totalExtractedBytes = 0;
  let normalizedPrefix = "";
  await new Promise<void>((resolveDone, rejectDone) => {
    yauzl.open(archive, { lazyEntries: true, validateEntrySizes: true }, (openError, zip) => {
      if (openError || !zip) return rejectDone(new InvalidArtifact("invalid_zip", openError?.message ?? "ZIP could not be opened"));
      let fileCount = 0; let extractedBytes = 0; let finished = false;
      const names = new Set<string>();
      const fail = (error: Error) => { if (!finished) { finished = true; zip.close(); rejectDone(error); } };
      zip.on("error", (error) => fail(new InvalidArtifact("invalid_zip", error.message)));
      zip.on("end", () => { if (!finished) { finished = true; resolveDone(); } });
      zip.on("entry", (entry) => { void (async () => {
        fileCount += 1; extractedBytes += entry.uncompressedSize; totalExtractedBytes = extractedBytes;
        if (fileCount > env.maxFiles || extractedBytes > env.maxExtractedBytes) throw new InvalidArtifact("artifact_too_large", "Archive exceeds expanded limits");
        const target = safeTarget(entry.fileName, root);
        if (names.has(target)) throw new InvalidArtifact("duplicate_path", `Duplicate path: ${entry.fileName}`);
        names.add(target);
        const type = (entry.externalFileAttributes >>> 16) & 0o170000;
        const directory = entry.fileName.endsWith("/");
        if (type !== 0 && type !== 0o100000 && !(directory && type === 0o040000)) throw new InvalidArtifact("forbidden_path", `Links and special files are forbidden: ${entry.fileName}`);
        if (directory) mkdirSync(target, { recursive: true });
        else {
          files.push(entry.fileName);
          mkdirSync(resolve(target, ".."), { recursive: true });
          const input = await new Promise<Readable>((resolveStream, rejectStream) => zip.openReadStream(entry, (error, stream) => error || !stream ? rejectStream(error ?? new Error("Missing stream")) : resolveStream(stream)));
          await pipeline(input, createWriteStream(target, { flags: "wx" }));
        }
        zip.readEntry();
      })().catch((error: unknown) => fail(error instanceof InvalidArtifact ? error : new InvalidArtifact("invalid_zip", error instanceof Error ? error.message : String(error)))); });
      zip.readEntry();
    });
  });
  // Validate every original path and archive limit before normalizing a project wrapper.
  const prefix = creatorArchivePrefix(files);
  if (prefix) {
    const wrappedRoot = join(root, prefix);
    const entries = await readdir(root);
    if (entries.length === 1 && entries[0] === prefix.slice(0, -1)) {
      normalizedPrefix = prefix;
      for (const name of await readdir(wrappedRoot)) await rename(join(wrappedRoot, name), join(root, name));
      await rm(wrappedRoot, { recursive: true });
    }
  }
  if (options?.requireIndex !== false) {
    if (!existsSync(join(root, "index.html"))) {
      const output = staticOutputDirectory(files.map(name => name.slice(normalizedPrefix.length)));
      if (output && output !== ".") {
        const staging = await mkdtemp(join(root, "..", "flumen-static-"));
        try {
          await rename(join(root, output), join(staging, "web"));
          await rm(root, { recursive: true });
          await rename(join(staging, "web"), root);
        } finally { await rm(staging, { recursive: true, force: true }); }
      }
    }
    const index = join(root, "index.html");
    if (!existsSync(index) || !statSync(index).isFile()) throw new InvalidArtifact("index_not_found", "index.html must be at the build root");
    if (statSync(index).size > 2 * 1024 * 1024) throw new InvalidArtifact("index_too_large", "index.html exceeds 2 MiB");
  }
  return { files: files.length, bytes: totalExtractedBytes, normalizedPrefix };
}

export async function extractZipArchive(archive: string, root: string, options?: { requireIndex?: boolean }) {
  return extractArchive(archive, root, options);
}

/** Apache configuration is valid input, but never executable or served by Flumen. */
export async function prepareWebBuild(root: string, engine: string, options?: { rootRelativeAssets?: boolean }) {
  let omitted = 0;
  async function visit(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.name.toLowerCase() === ".htaccess") { await unlink(path); omitted++; }
    }
  }
  await visit(root);
  const warnings = await validateWebBuild(root, engine, options);
  if (omitted) warnings.unshift(`unsupported_host_config: omitted ${omitted} .htaccess file(s); Flumen does not apply Apache rules. Check any required redirects, headers and access rules before publishing.`);
  return warnings;
}

export async function validateWebBuild(root: string, engine: string, options: { rootRelativeAssets?: boolean } = {}) {
  let index: string;
  try { index = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(join(root, "index.html"))); }
  catch { throw new InvalidArtifact("invalid_index", "index.html must be valid UTF-8"); }
  // Read actual HTML attributes, never strings inside scripts or comments.
  const warnings: string[] = [];
  function external(value: string, kind: string) {
    // HTTPS dependencies are supported; HTTP dependencies remain mixed content.
    try { const url = new URL(value, "https://preview.invalid"); if (url.protocol === "http:") warnings.push(`insecure_external_${kind}: ${url.origin}; use HTTPS to avoid browser mixed-content blocking`); } catch { /* Invalid URL remains a browser diagnostic. */ }
  }
  function* references(document: DefaultTreeAdapterMap["node"]): Generator<string> {
    const stack = [document];
    while (stack.length) {
      const node = stack.pop()!;
      if ("tagName" in node && "attrs" in node) {
        const attrs = Object.fromEntries(node.attrs.map(a => [a.name, a.value]));
        if (node.tagName === "script" && attrs.src) external(attrs.src, "script");
        if (node.tagName === "link" && attrs.rel === "stylesheet" && attrs.href) external(attrs.href, "stylesheet");
        if (node.tagName === "script" && attrs.type === "importmap") {
          try { const data = JSON.parse(node.childNodes.filter(n => "value" in n).map(n => "value" in n ? n.value : "").join("")); for (const value of Object.values(data.imports ?? {})) if (typeof value === "string") external(value, "module"); } catch { warnings.push("invalid_importmap: browser verification required"); }
        }
      }
      if ("attrs" in node) for (const attribute of node.attrs) {
        // Navigation links can be handled by the application's router; they are
        // not necessarily files. Validate resource references, not every anchor.
        if (attribute.name === "src" || attribute.name === "href" && "tagName" in node && node.tagName === "link" && !/^(?:preconnect|dns-prefetch)$/.test(node.attrs.find(a => a.name === "rel")?.value ?? "")) yield attribute.value.trim();
      }
      if ("childNodes" in node) for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
    }
  }
  for (const reference of references(parse(index))) {
    if (!reference || /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(reference)) continue;
    if (reference.startsWith("/") && options.rootRelativeAssets === false) throw new InvalidArtifact("absolute_asset_path", "Root-relative assets require configured isolated game origins");
    let pathname: string;
    try { pathname = decodeURIComponent(reference.split(/[?#]/, 1)[0]!).replace(/^\//, "").replace(/^(?:\.\/)+/, ""); } catch { throw new InvalidArtifact("invalid_asset_path", `Invalid asset: ${reference}`); }
    if (pathname && (!existsSync(safeTarget(pathname, root)) || !statSync(safeTarget(pathname, root)).isFile())) throw new InvalidArtifact("missing_asset", `Missing asset: ${pathname}`);
  }
  if (engine === "unity_web" && !existsSync(join(root, "Build"))) throw new InvalidArtifact("invalid_unity_export", "Unity WebGL export must include Build/");
  if (engine === "godot_web" && !(await readdir(root)).some((name) => name.endsWith(".pck"))) throw new InvalidArtifact("invalid_godot_export", "Godot Web export must include a .pck file");
  return [...new Set(warnings)];
}

async function sha256(path: string) { const hash = createHash("sha256"); for await (const chunk of createReadStream(path)) hash.update(chunk); return hash.digest("hex"); }

async function currentPublish(db: PlatformDb, gameId: string, generation: number) {
  return db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.publishGeneration, generation)) });
}

export async function processPublish(db: PlatformDb, gameId: string, generation: number) {
  let active = await currentPublish(db, gameId, generation);
  if (!active || !active.publishKind || !active.publishEngine || !["building", "validating"].includes(active.publishStatus)) {
    return;
  }
  const kind = active.publishKind;
  const engine = active.publishEngine;
  const requestedVisibility = active.publishVisibility ?? "public";
  const previousPublishedAt = active.publishedAt;

  const firstPublic = active.visibility !== "public" && requestedVisibility === "public";
  const uploadKey = publishUploadKey(gameId, generation, kind);
  const localUpload = localPublishUploadPath(gameId, generation, kind);
  const temp = await mkdtemp(join(tmpdir(), "flumen-platform-"));
  let buildLog = active.publishBuildLog ?? "";
  let sourceLogBase: string | undefined;
  let stagedPrefix: string | undefined;
  let committed = false;
  let server: ServerBundle | undefined;
  let stagedVersion: string | undefined;
  const progress: NonNullable<typeof active.publishProgress> = { phase: "queued", phaseStartedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), timingsMs: {} };
  function phase(name: string) {
    const now = Date.now();
    if (progress.phase !== name) {
      progress.timingsMs[progress.phase] = Math.max(progress.timingsMs[progress.phase] ?? 0, now - Date.parse(progress.phaseStartedAt));
      progress.phase = name; progress.phaseStartedAt = new Date(now).toISOString();
    }
    progress.updatedAt = new Date(now).toISOString();
  }
  async function stage(message: string) {
    phase(message.split(":", 1)[0]!);
    buildLog = truncateBuildLog(`${buildLog}\n[${new Date().toISOString()}] ${message}`);
    await db.update(games).set({ publishBuildLog: buildLog, publishProgress: progress, publishUpdatedAt: new Date() })
      .where(and(eq(games.id, gameId), eq(games.publishGeneration, generation)));
  }
  try {
    const uploadedArchive = join(temp, kind === "source" ? "source.zip" : "artifact.zip");
    await stage("download: reading uploaded ZIP");
    await archiveToFile(uploadKey, localUpload, uploadedArchive, event => stage(
      `download: attempt ${event.attempt} ${event.phase}${event.bytes !== undefined ? `; ${event.bytes} bytes` : ""}${event.code ? `; ${event.code}` : ""}`));
    await stage("checksum: verifying ZIP");
    let archive = uploadedArchive;
    let expectedHash = active.publishSha256;
    if (!expectedHash || await sha256(uploadedArchive) !== expectedHash) throw new InvalidArtifact("checksum_mismatch", "ZIP checksum mismatch");
    if (kind === "source") {
      await stage("build: compiling source project");
      const beforeBuild = buildLog; sourceLogBase = beforeBuild;
      const transferTimings = { ...progress.timingsMs };
      const built = await buildSourceArchive(uploadedArchive, temp, active.publishSettings ?? null, async event => {
        Object.assign(progress, event.progress, { timingsMs: { ...transferTimings, ...event.progress.timingsMs } });
        buildLog = truncateBuildLog(`${beforeBuild}\n${event.buildLog}`);
        await db.update(games).set({ publishBuildLog: buildLog, publishProgress: progress, publishUpdatedAt: new Date() })
          .where(and(eq(games.id, gameId), eq(games.publishGeneration, generation)));
      });
      server = built.serverBundle;
      archive = built.artifactPath;
      expectedHash = built.sha256;
      buildLog = truncateBuildLog(`${beforeBuild}\n${built.buildLog}`);
      const [stillCurrent] = await db.update(games).set({
        publishStatus: "validating",
        publishBuildLog: buildLog,
        publishUpdatedAt: new Date(),
      }).where(and(eq(games.id, gameId), eq(games.publishGeneration, generation), inArray(games.publishStatus, ["building", "validating"]))).returning();
      if (!stillCurrent) {
        await removeUpload(uploadKey, localUpload).catch(() => undefined);
        return;
      }
      active = stillCurrent;
    }
    const root = join(temp, "web");
    mkdirSync(root);
    if (statSync(archive).size > env.maxArchiveBytes) throw new InvalidArtifact("artifact_too_large", "Archive exceeds upload limit");
    if (!expectedHash || await sha256(archive) !== expectedHash) throw new InvalidArtifact("checksum_mismatch", "ZIP checksum mismatch");
    await stage("extract: checking archive paths and limits");
    await extractArchive(archive, root);
    await stage("validate: checking HTML resources");
    progress.warnings = await prepareWebBuild(root, engine, { rootRelativeAssets: Boolean(env.gamePreviewDomain) });
    for (const warning of progress.warnings) buildLog = truncateBuildLog(`${buildLog}\n[warning] ${warning}`);
    if (!await currentPublish(db, gameId, generation)) {
      await removeUpload(uploadKey, localUpload).catch(() => undefined);
      return;
    }
    if (server) await injectRuntimeClient(root, gameId, versionId(gameId, generation));
    stagedPrefix = artifactUploadPrefix(gameId, generation, active.uploadToDraft);
    await stage("upload: storing validated game files");
    const uploaded = await uploadGameArtifact(root, gameId, generation, active.uploadToDraft);
    if (uploaded.uploadMetrics) {
      const { files, bytes, durationMs, concurrency } = uploaded.uploadMetrics;
      buildLog = truncateBuildLog(`${buildLog}\n[artifact-upload] ${files} files, ${bytes} bytes, ${durationMs} ms, concurrency ${concurrency}`);
    }
    stagedPrefix = uploaded.artifactPrefix;
    stagedVersion = versionId(gameId, generation);
    await stage("activate: preparing game version");
    await prepareRuntime(db, active, uploaded, server);
    const [updated] = await db.transaction(async (tx) => {
      await runtimeLock(tx);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gameId}))`);
      const current = await tx.query.games.findFirst({ where: eq(games.id, gameId) });
      if (!current || current.publishGeneration !== generation) return [];
      const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
      if (service?.mode === "deleted") throw new Error("game_deleted");
      const draft = current.draftRevision;
      if (active!.uploadToDraft && !draft) throw new Error("draft_revision_missing");
      const [row] = await tx.update(games).set({
        ...(active!.uploadToDraft && draft ? {
          draftRevision: { ...draft, artifactPrefix: uploaded.artifactPrefix, version: draft.version + 1 },
        } : {
        artifactUrl: uploaded.artifactUrl,
        artifactPrefix: uploaded.artifactPrefix,
        engine,
        visibility: requestedVisibility,
        publishedAt: previousPublishedAt ?? new Date(),
        }),
        publishStatus: "ready",
        publishProgress: (() => { phase("ready"); return progress; })(),
        publishErrorCode: null,
        publishErrorMessage: null,
        publishBuildLog: buildLog,
        publishUpdatedAt: new Date(),
        updatedAt: new Date(),
      }).where(and(eq(games.id, gameId), eq(games.publishGeneration, generation))).returning();
      if (!row) return [];
      if (!active!.uploadToDraft) await activateRuntime(tx, gameId, stagedVersion!);
      if (firstPublic && !active!.uploadToDraft) {
        const followers = await tx.select({ userId: creatorFollows.followerId }).from(creatorFollows).where(eq(creatorFollows.creatorId, row.ownerId));
        for (const follower of followers) {
          await tx.insert(notifications).values({
            id: `ntf_${randomUUID().replaceAll("-", "")}`,
            userId: follower.userId,
            actorUserId: row.ownerId,
            gameId: row.id,
            type: "creator_published",
            dedupeKey: `published:${row.id}:${generation}:${follower.userId}`,
          }).onConflictDoNothing();
        }
      }
      return [row];
    });
    committed = Boolean(updated);
    if (!committed) throw new Error("publication_superseded");
    if (!active.uploadToDraft) await cleanupRuntimeHistory(db, gameId);
    await removeUpload(uploadKey, localUpload).catch(() => undefined);
  } catch (error) {
    if (!committed) {
      if (stagedVersion) {
        const alreadyActive = await db.transaction(async tx => {
          await runtimeLock(tx);
          const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
          if (service?.activeVersionId !== stagedVersion && service?.previousVersionId !== stagedVersion) {
            await tx.update(runtimeVersions).set({ desired: "deleted", serving: false }).where(eq(runtimeVersions.id, stagedVersion!));
          }
          return service?.activeVersionId === stagedVersion;
        });
        if (alreadyActive) return;
        await enqueueArtifactCleanup(`runtime/${gameId}/${stagedVersion}`);
      }
      if (error instanceof SourceBuildError) buildLog = truncateBuildLog(`${sourceLogBase ?? buildLog}\n${error.buildLog}`);
      const code = error instanceof InvalidArtifact || error instanceof SourceBuildError || error instanceof ArchiveDownloadError ? error.code : kind === "source" ? "build_failed" : "publish_failed";
      const message = error instanceof Error ? error.message : String(error);
      progress.errorPhase ??= progress.phase; phase("failed");
      await db.update(games).set({
        publishStatus: "failed",
        publishProgress: progress,
        publishErrorCode: code,
        publishErrorMessage: message,
        publishBuildLog: truncateBuildLog(buildLog),
        publishUpdatedAt: new Date(),
      }).where(and(eq(games.id, gameId), eq(games.publishGeneration, generation)));
      await enqueueArtifactCleanup(stagedPrefix);
      await removeUpload(uploadKey, localUpload).catch(() => undefined);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
