import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdtemp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import yauzl from "yauzl";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";
import { assertArchiveSize, MAX_GAME_FILES, MAX_EXTRACTED_BYTES } from "./limits.js";

export type VirtualFile = { path: string; content: string; encoding?: "utf8" | "base64" };

type BuildFile = { source: string; name: string; size: number };

const ALLOWED_DOT_SEGMENTS = new Set([".gitignore", ".dockerignore", ".editorconfig", ".prettierignore", ".eslintignore", ".npmignore"]);
const BUILD_IGNORED_SEGMENTS = new Set([".git", ".turbo", "node_modules"]);
const SOURCE_IGNORED_SEGMENTS = new Set([...BUILD_IGNORED_SEGMENTS, "coverage", "dist"]);

function forbiddenPath(name: string) {
  const lower = name.toLowerCase();
  if (lower === "node_modules") return true;
  if (/^(?:credentials|service-account)(?:[-_.]|$)/.test(lower)) return true;
  if (/\.(?:pem|key|p12|pfx)$/.test(lower)) return true;
  if (lower === "id_rsa" || lower === "id_ed25519") return true;
  if (!lower.startsWith(".")) return false;
  return !ALLOWED_DOT_SEGMENTS.has(lower);
}

async function collectBuildFiles(root: string, options?: { requireIndex?: boolean; source?: boolean }) {
  const files: BuildFile[] = [];
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const ignoredSegments = options?.source ? SOURCE_IGNORED_SEGMENTS : BUILD_IGNORED_SEGMENTS;
      if (ignoredSegments.has(entry.name) || entry.name.startsWith(".flumen-")) continue;
      const path = join(dir, entry.name);
      const stat = await lstat(path);
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1) || (!stat.isFile() && !stat.isDirectory())) {
        throw new Error(`Cannot publish "${relative(root, path)}": symbolic links and special files are not supported. Copy the real file into the publish directory.`);
      }
      if (forbiddenPath(entry.name)) {
        throw new Error(`Cannot publish "${relative(root, path)}": it looks like a hidden or sensitive file. Remove it or publish a clean build directory.`);
      }
      if (stat.isDirectory()) await visit(path); else files.push({ source: path, name: relative(root, path).split(sep).join("/"), size: stat.size });
      if (files.length > MAX_GAME_FILES) throw new Error("The publish directory contains more than 15,000 files. Publish the generated build folder instead of the whole project.");
    }
  }
  await visit(root);
  files.sort((a, b) => a.name.localeCompare(b.name));
  if (options?.requireIndex !== false && !files.some((file) => file.name === "index.html")) {
    throw new Error("No index.html was found at the root of the publish directory. Pass the built site with --dir, or pass the source project with --source so Flumen can build it.");
  }
  if (files.reduce((total, file) => total + file.size, 0) > MAX_EXTRACTED_BYTES) throw new Error("The unpacked game is larger than the 2 GiB limit. Remove unused assets and try again.");
  return files;
}

async function zipFiles(files: BuildFile[], label: string) {
  const temp = await mkdtemp(join(tmpdir(), `flumen-${label}-`));
  const archive = join(temp, "archive.zip");
  const zip = new yazl.ZipFile();
  for (const file of files) zip.addFile(file.source, file.name, { mtime: new Date("1980-01-01T00:00:00Z"), mode: 0o644 });
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(archive));
  try { assertArchiveSize((await stat(archive)).size); }
  catch (error) { await rm(temp, { recursive: true, force: true }); throw error; }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const names = files.map((file) => file.name);
  const engine = names.some((name) => name.endsWith(".loader.js")) ? "unity_web" as const : names.some((name) => name.endsWith(".pck")) ? "godot_web" as const : "html5" as const;
  return { archive, temp, sha256: hash.digest("hex"), engine, fileCount: files.length };
}

export async function packageBuild(buildDir: string) {
  const root = resolve(buildDir);
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Cannot publish "${root}": --dir must point to a regular directory.`);
  const files = await collectBuildFiles(root);
  return zipFiles(files, "build");
}

export async function packageSourceDir(sourceDir: string) {
  const root = resolve(sourceDir);
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Cannot build "${root}": --source must point to a regular directory.`);
  const files = await collectBuildFiles(root, { requireIndex: false, source: true });
  if (!files.some((file) => file.name === "package.json" || file.name === "flumen.json")) throw new Error("No package.json or flumen.json was found at the project root. Use --dir for a built static game, or add package.json (client only) or flumen.json (client and server).");
  return { ...(await zipFiles(files, "source")), kind: "source" as const };
}

export async function materializeVirtualFiles(files: VirtualFile[]) {
  const root = await mkdtemp(join(tmpdir(), "flumen-files-"));
  for (const file of files) {
    const normalized = file.path.replace(/^\/+/, "").split("\\").join("/");
    if (!normalized || normalized.includes("..") || forbiddenPath(normalized.split("/").pop() ?? "")) throw new Error(`Forbidden virtual path: ${file.path}`);
    const target = join(root, normalized);
    await mkdir(resolve(target, ".."), { recursive: true });
    const body = file.encoding === "base64" ? Buffer.from(file.content, "base64") : Buffer.from(file.content, "utf8");
    await writeFile(target, body);
  }
  return root;
}

export function detectDeployKind(paths: string[], explicit?: "source" | "static") {
  if (explicit) return explicit;
  let normalized = paths.map((path) => path.replace(/^\/+/, "")).filter(path => !path.endsWith("/"));
  const folder = normalized[0]?.split("/")[0];
  if (folder && normalized.every(path => path.startsWith(`${folder}/`))) {
    const relative = normalized.map(path => path.slice(folder.length + 1));
    if (["index.html", "package.json", "flumen.json"].some(marker => relative.includes(marker))) normalized = relative;
  }
  if (normalized.includes("package.json") || normalized.includes("flumen.json")) return "source";
  if (normalized.includes("index.html")) return "static";
  throw new Error("Could not detect deploy kind: include package.json or flumen.json (source), or index.html (static), or pass artifact explicitly");
}

export async function packageFromVirtualFiles(files: VirtualFile[], kind?: "source" | "static") {
  const root = await materializeVirtualFiles(files);
  const paths = files.map((file) => file.path.replace(/^\/+/, ""));
  const resolvedKind = detectDeployKind(paths, kind);
  if (resolvedKind === "source") {
    const result = await packageSourceDir(root);
    return { ...result, materializedRoot: root };
  }
  const result = await packageBuild(root);
  return { ...result, kind: "static" as const, materializedRoot: root };
}

async function listZipEntryNames(archivePath: string) {
  return new Promise<string[]>((resolveNames, rejectNames) => {
    yauzl.open(archivePath, { lazyEntries: true }, (error: Error | null, zip: yauzl.ZipFile | undefined) => {
      if (error || !zip) return rejectNames(error ?? new Error("ZIP could not be opened"));
      const names: string[] = [];
      zip.on("entry", (entry: yauzl.Entry) => {
        names.push(entry.fileName.replace(/^\/+/, ""));
        zip.readEntry();
      });
      zip.on("end", () => resolveNames(names));
      zip.on("error", rejectNames);
      zip.readEntry();
    });
  });
}

export async function packageArchiveFile(archivePath: string, kind?: "source" | "static") {
  const archive = resolve(archivePath);
  const stat = await lstat(archive);
  if (!stat.isFile()) throw new Error("Archive path is not a file");
  assertArchiveSize(stat.size);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const resolvedKind = kind ?? detectDeployKind(await listZipEntryNames(archive));
  return { archive, temp: null as string | null, sha256: hash.digest("hex"), engine: "html5" as const, fileCount: 0, kind: resolvedKind };
}
