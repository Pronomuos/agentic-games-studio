import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import type { Db } from "@flumen/db";
import {
  finishCreatorDeployment,
  getCreatorDeployment,
  markCreatorDeploymentFailed,
  markCreatorDeploymentValidating,
} from "@flumen/db";
import yauzl from "yauzl";
import { env } from "./env.js";
import { getObjectStorageClient } from "./storage/client.js";
import { uploadDistToR2 } from "./storage/releases.js";

class InvalidArtifact extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

async function archiveToFile(key: string, deploymentId: string, destination: string) {
  const client = getObjectStorageClient();
  if (!client) {
    const source = join(env.localCreatorUploadsRoot, `${deploymentId}.zip`);
    if (!existsSync(source)) throw new Error("uploaded_archive_missing");
    await pipeline(createReadStream(source), createWriteStream(destination));
    return;
  }
  const object = await client.send(new GetObjectCommand({ Bucket: env.creatorUploadBucket, Key: key }));
  if (!object.Body) throw new Error("uploaded_archive_missing");
  await pipeline(object.Body as Readable, createWriteStream(destination));
}

async function removeUploadedArchive(key: string, deploymentId: string) {
  const client = getObjectStorageClient();
  if (client) await client.send(new DeleteObjectCommand({ Bucket: env.creatorUploadBucket, Key: key }));
  else await unlink(join(env.localCreatorUploadsRoot, `${deploymentId}.zip`)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

async function sha256File(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function validateEntryName(name: string, root: string) {
  if (!name || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[a-z]:/i.test(name)) {
    throw new InvalidArtifact("forbidden_path", `Unsafe ZIP path: ${name.slice(0, 120)}`);
  }
  const parts = name.split("/").filter(Boolean);
  if (parts.some((part) => {
    const lower = part.toLowerCase();
    return lower === ".." || lower === "." || lower.startsWith(".") ||
      lower === "node_modules" || /^(?:credentials|service-account)(?:[-_.]|$)/.test(lower) ||
      /\.(?:pem|key|p12|pfx)$/.test(lower) || lower === "id_rsa" || lower === "id_ed25519";
  })) {
    throw new InvalidArtifact("forbidden_path", `Forbidden ZIP path: ${name.slice(0, 120)}`);
  }
  const target = resolve(root, name);
  if (!target.startsWith(`${resolve(root)}${sep}`)) {
    throw new InvalidArtifact("forbidden_path", `Unsafe ZIP path: ${name.slice(0, 120)}`);
  }
  return target;
}

export async function validateWebBuild(root: string, engine: string) {
  let index: string;
  try { index = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(join(root, "index.html"))); }
  catch { throw new InvalidArtifact("invalid_index", "index.html must be valid UTF-8"); }
  for (const match of index.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const reference = match[1]!;
    if (/^(?:https?:|data:|blob:|mailto:|#|\/\/)/i.test(reference)) continue;
    if (reference.startsWith("/")) {
      throw new InvalidArtifact("absolute_asset_path", `Root-relative asset ${reference} will not load from a release subpath`);
    }
    let pathname: string;
    try { pathname = decodeURIComponent(reference.split(/[?#]/, 1)[0]!).replace(/^(?:\.\/)+/, ""); }
    catch { throw new InvalidArtifact("invalid_asset_path", `Invalid asset reference: ${reference}`); }
    if (!pathname) continue;
    const target = validateEntryName(pathname, root);
    if (!existsSync(target) || !statSync(target).isFile()) {
      throw new InvalidArtifact("missing_asset", `index.html references a missing file: ${pathname}`);
    }
  }
  if (engine === "unity_web" && !existsSync(join(root, "Build"))) {
    throw new InvalidArtifact("invalid_unity_export", "Unity WebGL export must include its Build directory");
  }
  if (engine === "godot_web") {
    const entries = await readdir(root);
    if (!entries.some((name) => name.endsWith(".pck"))) {
      throw new InvalidArtifact("invalid_godot_export", "Godot Web export must include its .pck package");
    }
  }
}

export async function extractArchive(archive: string, root: string) {
  await new Promise<void>((resolveDone, rejectDone) => {
    yauzl.open(archive, { lazyEntries: true, validateEntrySizes: true }, (openError, zip) => {
      if (openError || !zip) {
        rejectDone(new InvalidArtifact("invalid_zip", openError?.message ?? "ZIP could not be opened"));
        return;
      }
      let files = 0;
      let extractedBytes = 0;
      let finished = false;
      const names = new Set<string>();
      const fail = (error: Error) => {
        if (finished) return;
        finished = true;
        zip.close();
        rejectDone(error);
      };
      zip.on("error", (error) => fail(new InvalidArtifact("invalid_zip", error.message)));
      zip.on("end", () => {
        if (finished) return;
        finished = true;
        resolveDone();
      });
      zip.on("entry", (entry) => {
        void (async () => {
          files += 1;
          extractedBytes += entry.uncompressedSize;
          if (files > env.creatorMaxFiles || extractedBytes > env.creatorMaxExtractedBytes) {
            throw new InvalidArtifact("artifact_too_large", "Archive exceeds file count or expanded-size limits");
          }
          const target = validateEntryName(entry.fileName, root);
          if (names.has(target)) throw new InvalidArtifact("duplicate_path", `Duplicate ZIP path: ${entry.fileName}`);
          names.add(target);
          const type = (entry.externalFileAttributes >>> 16) & 0o170000;
          const directory = entry.fileName.endsWith("/");
          if (type !== 0 && type !== 0o100000 && !(directory && type === 0o040000)) {
            throw new InvalidArtifact("forbidden_path", `Links and special files are forbidden: ${entry.fileName}`);
          }
          if (directory) {
            mkdirSync(target, { recursive: true });
          } else {
            mkdirSync(resolve(target, ".."), { recursive: true });
            const input = await new Promise<Readable>((resolveStream, rejectStream) => {
              zip.openReadStream(entry, (streamError, stream) => {
                if (streamError || !stream) rejectStream(streamError ?? new Error("Missing ZIP stream"));
                else resolveStream(stream);
              });
            });
            await pipeline(input, createWriteStream(target, { flags: "wx" }));
          }
          zip.readEntry();
        })().catch((error: unknown) => fail(error instanceof InvalidArtifact
          ? error : new InvalidArtifact("invalid_zip", error instanceof Error ? error.message : String(error))));
      });
      zip.readEntry();
    });
  });
  const index = join(root, "index.html");
  if (!existsSync(index) || !statSync(index).isFile()) {
    throw new InvalidArtifact("index_not_found", "The web build must contain index.html at its root");
  }
  if (statSync(index).size > 2 * 1024 * 1024) {
    throw new InvalidArtifact("index_too_large", "index.html exceeds 2 MiB");
  }
}

export async function processCreatorDeployment(db: Db, deploymentId: string) {
  const deployment = await getCreatorDeployment(db, deploymentId);
  if (!deployment || deployment.status === "ready" || deployment.status === "failed") return;
  if (deployment.status !== "uploaded" && deployment.status !== "validating") return;
  const active = await markCreatorDeploymentValidating(db, deploymentId);
  if (!active) return;
  const temp = await mkdtemp(join(tmpdir(), "flumen-creator-"));
  try {
    const archive = join(temp, "build.zip");
    const extracted = join(temp, "web");
    mkdirSync(extracted);
    await archiveToFile(active.archiveKey, active.id, archive);
    if (statSync(archive).size > env.creatorMaxArchiveBytes) {
      throw new InvalidArtifact("artifact_too_large", "Archive exceeds upload limit");
    }
    if (await sha256File(archive) !== active.sha256) {
      throw new InvalidArtifact("checksum_mismatch", "Uploaded ZIP checksum does not match");
    }
    await extractArchive(archive, extracted);
    await validateWebBuild(extracted, active.engine);
    const releaseId = `rel_ext_${active.id.slice(4)}`;
    const artifactUrl = await uploadDistToR2(extracted, releaseId, env.creatorPlayBaseUrl, env.creatorR2Bucket);
    await finishCreatorDeployment(db, deploymentId, artifactUrl);
    await removeUploadedArchive(active.archiveKey, active.id).catch((error) => console.warn("[creator] upload cleanup deferred", active.id, error));
    console.log("[creator] release ready", active.gameId, releaseId, basename(archive));
  } catch (error) {
    if (error instanceof InvalidArtifact) {
      await markCreatorDeploymentFailed(db, deploymentId, error.code, error.message);
      await removeUploadedArchive(active.archiveKey, active.id).catch((cleanupError) => console.warn("[creator] upload cleanup deferred", active.id, cleanupError));
      return;
    }
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
