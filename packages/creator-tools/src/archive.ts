import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";

type BuildFile = { source: string; name: string; size: number };
async function collectBuildFiles(root: string) {
  const files: BuildFile[] = [];
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const stat = await lstat(path);
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1) || (!stat.isFile() && !stat.isDirectory())) throw new Error(`Forbidden link or special file: ${relative(root, path)}`);
      const lower = entry.name.toLowerCase();
      if (lower.startsWith(".") || lower === "node_modules" || /^(?:credentials|service-account)(?:[-_.]|$)/.test(lower) || /\.(?:pem|key|p12|pfx)$/.test(lower) || lower === "id_rsa" || lower === "id_ed25519") throw new Error(`Forbidden build path: ${relative(root, path)}`);
      if (stat.isDirectory()) await visit(path); else files.push({ source: path, name: relative(root, path).split(sep).join("/"), size: stat.size });
      if (files.length > 10_000) throw new Error("Build contains more than 10,000 files");
    }
  }
  await visit(root);
  files.sort((a, b) => a.name.localeCompare(b.name));
  if (!files.some((file) => file.name === "index.html")) throw new Error("Web build must have index.html at its root");
  if (files.reduce((total, file) => total + file.size, 0) > 2 * 1024 ** 3) throw new Error("Web build exceeds 2 GiB expanded size limit");
  return files;
}
export async function packageBuild(buildDir: string) {
  const root = resolve(buildDir);
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Build directory is not a regular directory");
  const files = await collectBuildFiles(root);
  const temp = await mkdtemp(join(tmpdir(), "flumen-build-"));
  const archive = join(temp, "build.zip");
  const zip = new yazl.ZipFile();
  for (const file of files) zip.addFile(file.source, file.name, { mtime: new Date("1980-01-01T00:00:00Z"), mode: 0o644 });
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(archive));
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const names = files.map((file) => file.name);
  return { archive, temp, sha256: hash.digest("hex"), engine: names.some((name) => name.endsWith(".loader.js")) ? "unity_web" : names.some((name) => name.endsWith(".pck")) ? "godot_web" : "html5", fileCount: files.length };
}
