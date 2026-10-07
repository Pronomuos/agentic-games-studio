import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { and, eq, inArray } from "drizzle-orm";
import yauzl from "yauzl";
import { creatorDeployments, gameReleases, games, type PlatformDb } from "@flumen/platform-db";
import { env } from "./env.js";
import { storageClient, uploadRelease } from "./storage.js";

class InvalidArtifact extends Error { constructor(readonly code: string, message: string) { super(message); } }

async function archiveToFile(key: string, deploymentId: string, destination: string) {
  const client = storageClient();
  if (!client) {
    const source = join(env.localUploadsRoot, `${deploymentId}.zip`);
    if (!existsSync(source)) throw new Error("uploaded_archive_missing");
    await pipeline(createReadStream(source), createWriteStream(destination));
    return;
  }
  const object = await client.send(new GetObjectCommand({ Bucket: env.uploadBucket, Key: key }));
  if (!object.Body) throw new Error("uploaded_archive_missing");
  await pipeline(object.Body as Readable, createWriteStream(destination));
}

async function removeArchive(key: string, deploymentId: string) {
  const client = storageClient();
  if (client) await client.send(new DeleteObjectCommand({ Bucket: env.uploadBucket, Key: key }));
  else await unlink(join(env.localUploadsRoot, `${deploymentId}.zip`)).catch(() => undefined);
}

function safeTarget(name: string, root: string) {
  if (!name || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[a-z]:/i.test(name)) throw new InvalidArtifact("forbidden_path", `Unsafe path: ${name.slice(0, 120)}`);
  const parts = name.split("/").filter(Boolean);
  if (parts.some((part) => { const lower = part.toLowerCase(); return lower === "." || lower === ".." || lower.startsWith(".") || lower === "node_modules" || /^(?:credentials|service-account)(?:[-_.]|$)/.test(lower) || /\.(?:pem|key|p12|pfx)$/.test(lower) || lower === "id_rsa" || lower === "id_ed25519"; })) throw new InvalidArtifact("forbidden_path", `Forbidden path: ${name.slice(0, 120)}`);
  const target = resolve(root, name);
  if (!target.startsWith(`${resolve(root)}${sep}`)) throw new InvalidArtifact("forbidden_path", `Unsafe path: ${name.slice(0, 120)}`);
  return target;
}

export async function extractArchive(archive: string, root: string) {
  await new Promise<void>((resolveDone, rejectDone) => {
    yauzl.open(archive, { lazyEntries: true, validateEntrySizes: true }, (openError, zip) => {
      if (openError || !zip) return rejectDone(new InvalidArtifact("invalid_zip", openError?.message ?? "ZIP could not be opened"));
      let fileCount = 0; let extractedBytes = 0; let finished = false;
      const names = new Set<string>();
      const fail = (error: Error) => { if (!finished) { finished = true; zip.close(); rejectDone(error); } };
      zip.on("error", (error) => fail(new InvalidArtifact("invalid_zip", error.message)));
      zip.on("end", () => { if (!finished) { finished = true; resolveDone(); } });
      zip.on("entry", (entry) => { void (async () => {
        fileCount += 1; extractedBytes += entry.uncompressedSize;
        if (fileCount > env.maxFiles || extractedBytes > env.maxExtractedBytes) throw new InvalidArtifact("artifact_too_large", "Archive exceeds expanded limits");
        const target = safeTarget(entry.fileName, root);
        if (names.has(target)) throw new InvalidArtifact("duplicate_path", `Duplicate path: ${entry.fileName}`);
        names.add(target);
        const type = (entry.externalFileAttributes >>> 16) & 0o170000;
        const directory = entry.fileName.endsWith("/");
        if (type !== 0 && type !== 0o100000 && !(directory && type === 0o040000)) throw new InvalidArtifact("forbidden_path", `Links and special files are forbidden: ${entry.fileName}`);
        if (directory) mkdirSync(target, { recursive: true });
        else {
          mkdirSync(resolve(target, ".."), { recursive: true });
          const input = await new Promise<Readable>((resolveStream, rejectStream) => zip.openReadStream(entry, (error, stream) => error || !stream ? rejectStream(error ?? new Error("Missing stream")) : resolveStream(stream)));
          await pipeline(input, createWriteStream(target, { flags: "wx" }));
        }
        zip.readEntry();
      })().catch((error: unknown) => fail(error instanceof InvalidArtifact ? error : new InvalidArtifact("invalid_zip", error instanceof Error ? error.message : String(error)))); });
      zip.readEntry();
    });
  });
  const index = join(root, "index.html");
  if (!existsSync(index) || !statSync(index).isFile()) throw new InvalidArtifact("index_not_found", "index.html must be at the build root");
  if (statSync(index).size > 2 * 1024 * 1024) throw new InvalidArtifact("index_too_large", "index.html exceeds 2 MiB");
}

export async function validateWebBuild(root: string, engine: string) {
  let index: string;
  try { index = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(join(root, "index.html"))); }
  catch { throw new InvalidArtifact("invalid_index", "index.html must be valid UTF-8"); }
  for (const match of index.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const reference = match[1]!;
    if (/^(?:https?:|data:|blob:|mailto:|#|\/\/)/i.test(reference)) continue;
    if (reference.startsWith("/")) throw new InvalidArtifact("absolute_asset_path", `Root-relative asset will not load: ${reference}`);
    let pathname: string;
    try { pathname = decodeURIComponent(reference.split(/[?#]/, 1)[0]!); } catch { throw new InvalidArtifact("invalid_asset_path", `Invalid asset: ${reference}`); }
    if (pathname && (!existsSync(safeTarget(pathname, root)) || !statSync(safeTarget(pathname, root)).isFile())) throw new InvalidArtifact("missing_asset", `Missing asset: ${pathname}`);
  }
  if (engine === "unity_web" && !existsSync(join(root, "Build"))) throw new InvalidArtifact("invalid_unity_export", "Unity WebGL export must include Build/");
  if (engine === "godot_web" && !(await readdir(root)).some((name) => name.endsWith(".pck"))) throw new InvalidArtifact("invalid_godot_export", "Godot Web export must include a .pck file");
}

async function sha256(path: string) { const hash = createHash("sha256"); for await (const chunk of createReadStream(path)) hash.update(chunk); return hash.digest("hex"); }

export async function processDeployment(db: PlatformDb, deploymentId: string) {
  const deployment = await db.query.creatorDeployments.findFirst({ where: eq(creatorDeployments.id, deploymentId) });
  if (!deployment || !["uploaded", "validating"].includes(deployment.status)) return;
  const [active] = await db.update(creatorDeployments).set({ status: "validating", updatedAt: new Date() }).where(and(eq(creatorDeployments.id, deployment.id), inArray(creatorDeployments.status, ["uploaded", "validating"]))).returning();
  if (!active) return;
  const temp = await mkdtemp(join(tmpdir(), "flumen-platform-"));
  try {
    const archive = join(temp, "build.zip"); const root = join(temp, "web"); mkdirSync(root);
    await archiveToFile(active.archiveKey, active.id, archive);
    if (statSync(archive).size > env.maxArchiveBytes) throw new InvalidArtifact("artifact_too_large", "Archive exceeds upload limit");
    if (await sha256(archive) !== active.sha256) throw new InvalidArtifact("checksum_mismatch", "ZIP checksum mismatch");
    await extractArchive(archive, root); await validateWebBuild(root, active.engine);
    const releaseId = `rel_${active.id.slice(4)}`;
    const artifactUrl = await uploadRelease(root, releaseId);
    await db.transaction(async (tx) => {
      await tx.insert(gameReleases).values({ id: releaseId, gameId: active.gameId, artifactUrl, sourceHash: active.sha256 }).onConflictDoNothing();
      await tx.update(creatorDeployments).set({ status: "ready", releaseId, errorCode: null, errorMessage: null, updatedAt: new Date() }).where(eq(creatorDeployments.id, active.id));
      await tx.update(games).set({ draftReleaseId: releaseId, engine: active.engine, updatedAt: new Date() }).where(eq(games.id, active.gameId));
    });
    await removeArchive(active.archiveKey, active.id).catch(() => undefined);
  } catch (error) {
    if (error instanceof InvalidArtifact) {
      await db.update(creatorDeployments).set({ status: "failed", errorCode: error.code, errorMessage: error.message, updatedAt: new Date() }).where(eq(creatorDeployments.id, active.id));
      await removeArchive(active.archiveKey, active.id).catch(() => undefined);
      return;
    }
    throw error;
  } finally { await rm(temp, { recursive: true, force: true }); }
}
