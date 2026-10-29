import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { creatorArchivePrefix, detectDeployKind, forbiddenCreatorArtifactSegment, DEFAULT_GAME_FILE_COUNT, DEFAULT_GAME_EXTRACTED_BYTES } from "@flumen/shared";
import { readZipPackageJson } from "./zip-project.js";
import type { McpVirtualFile } from "@flumen/platform-db";
import yauzl from "yauzl";
import yazl from "yazl";

export const INLINE_FILE_LIMIT = 10 * 1024 * 1024;
export function validateVirtualFiles(files: McpVirtualFile[]) {
  if (!files.length || files.length > DEFAULT_GAME_FILE_COUNT) throw new Error("invalid_file_count");
  const names = new Set<string>();
  let bytes = 0;
  return files.map(file => {
    const path = file.path;
    if (!path || path.length > 1024 || path.includes("\\") || path.includes("\0") || path.startsWith("/") || /^[a-z]:/i.test(path)
      || path.split("/").some(part => !part || part === "." || part === ".." || forbiddenCreatorArtifactSegment(part))) throw new Error("forbidden_path");
    if (names.has(path)) throw new Error("duplicate_path");
    names.add(path);
    if (file.encoding === "base64" && (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content))) throw new Error("invalid_base64");
    const content = Buffer.from(file.content, file.encoding === "base64" ? "base64" : "utf8");
    bytes += content.length;
    if (bytes > INLINE_FILE_LIMIT) throw new Error("inline_files_too_large");
    return { path, content };
  });
}

export async function writeVirtualArchive(files: McpVirtualFile[], destination: string) {
  const zip = new yazl.ZipFile();
  for (const file of validateVirtualFiles(files).sort((a, b) => a.path.localeCompare(b.path))) {
    zip.addBuffer(file.content, file.path, { mtime: new Date("1980-01-01T00:00:00Z"), mode: 0o644 });
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(destination, { flags: "wx" }));
}

export async function inspectPublishArchive(archive: string, explicitKind?: "source" | "static", maxFiles = DEFAULT_GAME_FILE_COUNT, maxExpanded = DEFAULT_GAME_EXTRACTED_BYTES) {
  const names = await new Promise<string[]>((resolve, reject) => {
    yauzl.open(archive, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) return reject(new Error("invalid_zip"));
      const entries: string[] = []; const seen = new Set<string>(); let expanded = 0;
      const fail = (code: string) => { zip.close(); reject(new Error(code)); };
      zip.on("error", () => fail("invalid_zip"));
      zip.on("entry", (entry: yauzl.Entry) => {
        const name = entry.fileName.replace(/\/$/, "");
        const type = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (!name || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[a-z]:/i.test(name)
          || name.split("/").some(part => !part || part === "." || part === ".." || forbiddenCreatorArtifactSegment(part))
          || (type !== 0 && type !== 0o100000 && !(entry.fileName.endsWith("/") && type === 0o040000))) return fail("forbidden_path");
        if (seen.has(name)) return fail("duplicate_path");
        seen.add(name); expanded += entry.uncompressedSize;
        if (seen.size > maxFiles || expanded > maxExpanded) return fail("artifact_too_large");
        if (!entry.fileName.endsWith("/")) entries.push(name);
        zip.readEntry();
      });
      zip.on("end", () => resolve(entries));
      zip.readEntry();
    });
  });
  const metadataPath = creatorArchivePrefix(names) + "package.json";
  const pkg = !explicitKind && names.includes(metadataPath) ? await readZipPackageJson(archive, metadataPath) : undefined;
  const kind = detectDeployKind(names, explicitKind, pkg);
  const engine = names.some(name => name.endsWith(".loader.js")) ? "unity_web" as const : names.some(name => name.endsWith(".pck")) ? "godot_web" as const : "html5" as const;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  return { kind, engine, sha256: hash.digest("hex") };
}
