import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";
import type { GamesUploadProjectSettings } from "@flumen/platform-db";
import { parseGameManifest, projectPath, type GameProjectManifest } from "@flumen/shared";
import type { ServerBundle } from "./runtime.js";
import { extractZipArchive } from "./deploy.js";
import { env } from "./env.js";
import { writeBoundedBuildFile } from "./build-download.js";

const MAX_BUILD_LOG = 32_768;

export class SourceBuildError extends Error {
  constructor(public readonly code: string, public readonly buildLog: string) {
    super(code);
    this.name = "SourceBuildError";
  }
}

export function truncateBuildLog(text: string) {
  if (text.length <= MAX_BUILD_LOG) return text;
  return text.slice(-MAX_BUILD_LOG);
}

async function sha256File(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function defaultInstallCommand(root: string) {
  if (existsSync(join(root, "pnpm-lock.yaml"))) return "pnpm install --frozen-lockfile";
  if (existsSync(join(root, "package-lock.json"))) return "npm ci";
  return "npm install";
}

async function defaultBuildCommand(root: string) {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { scripts?: { build?: string } };
  // Vite defaults to /assets, while games are hosted below immutable version paths.
  return typeof pkg.scripts?.build === "string" && /(?:^|[;&|]\s*)(?:npx\s+)?vite\s+build\b/.test(pkg.scripts.build)
    ? "npm run build -- --base=./" : "npm run build";
}

function runCommand(cwd: string, command: string, log: string[]) {
  try {
    const output = execSync(command, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024, env: { ...process.env, CI: "true" } });
    if (output) log.push(output);
    return 0;
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; status?: number };
    if (err.stdout) log.push(String(err.stdout));
    if (err.stderr) log.push(String(err.stderr));
    return err.status ?? 1;
  }
}

async function zipDirectory(root: string, destination: string) {
  const files: { source: string; name: string }[] = [];
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path);
      else files.push({ source: path, name: relative(root, path).split(sep).join("/") });
    }
  }
  await visit(root);
  if (!files.some((file) => file.name === "index.html")) throw new Error("build_output_missing_index");
  const zip = new yazl.ZipFile();
  for (const file of files) zip.addFile(file.source, file.name, { mtime: new Date("1980-01-01T00:00:00Z"), mode: 0o644 });
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(destination));
}

async function runLocalBuild(workspace: string, settings: GamesUploadProjectSettings | null, log: string[]) {
  const root = settings?.rootDirectory ? join(workspace, settings.rootDirectory) : workspace;
  if (!existsSync(join(root, "package.json"))) throw new Error("package_json_missing");
  const install = settings?.installCommand ?? defaultInstallCommand(root);
  const build = settings?.buildCommand ?? await defaultBuildCommand(root);
  const installCode = runCommand(root, install, log);
  if (installCode !== 0) throw new Error("install_failed");
  const buildCode = runCommand(root, build, log);
  if (buildCode !== 0) throw new Error("build_failed");
  const outputDir = settings?.outputDirectory ?? "dist";
  const outputRoot = join(root, outputDir);
  if (!existsSync(outputRoot) || !statSync(outputRoot).isDirectory()) throw new Error("build_output_missing");
  return outputRoot;
}

async function runE2bBuild(workspace: string, settings: GamesUploadProjectSettings | null, log: string[], manifest?: GameProjectManifest) {
  if (!env.e2bApiKey || !env.e2bCreatorBuildTemplateId) throw new Error("e2b_not_configured");
  const { Sandbox } = await import("@e2b/code-interpreter");
  const sandbox = await Sandbox.create(env.e2bCreatorBuildTemplateId, {
    apiKey: env.e2bApiKey,
    timeoutMs: env.e2bSandboxTimeoutMs,
  });
  try {
    const remoteRoot = "/home/user/project";
    const root = settings?.rootDirectory ? `${remoteRoot}/${settings.rootDirectory.replace(/^\/+/, "")}` : remoteRoot;
    async function uploadDir(local: string, remote: string) {
      for (const entry of await readdir(local, { withFileTypes: true })) {
        const localPath = join(local, entry.name);
        const remotePath = `${remote}/${entry.name}`;
        if (entry.isDirectory()) {
          await sandbox.commands.run(`mkdir -p ${JSON.stringify(remotePath)}`);
          await uploadDir(localPath, remotePath);
        } else {
          const body = await readFile(localPath);
          const arrayBuffer = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
          await sandbox.files.write(remotePath, arrayBuffer as ArrayBuffer);
        }
      }
    }
    await sandbox.commands.run(`mkdir -p ${JSON.stringify(remoteRoot)}`);
    await uploadDir(workspace, remoteRoot);
    const install = settings?.installCommand ?? defaultInstallCommand(workspace);
    const build = settings?.buildCommand ?? await defaultBuildCommand(settings?.rootDirectory ? join(workspace, settings.rootDirectory) : workspace);
    const run = async (command: string, failureCode: string, cwd = root) => {
      try {
        const result = await sandbox.commands.run(command, { cwd, timeoutMs: env.e2bSandboxTimeoutMs });
        log.push(result.stdout, result.stderr);
        if (result.exitCode !== 0) throw new Error(failureCode);
      } catch (error) {
        const result = error as { stdout?: unknown; stderr?: unknown };
        if (result.stdout) log.push(String(result.stdout));
        if (result.stderr) log.push(String(result.stderr));
        throw new Error(failureCode);
      }
    };
    if (manifest) await run("node -e \"if(process.versions.node.split('.')[0]!=='24'||process.platform!=='linux'||process.arch!=='x64')process.exit(1)\"", "server_build_environment_must_be_node24_linux_amd64");
    await run(install, "install_failed");
    await run(build, "build_failed");
    const outputDir = settings?.outputDirectory ?? "dist";
    const remoteOutput = `${root}/${outputDir.replace(/^\/+/, "")}`;
    const localOutput = join(workspace, "build-output");
    mkdirSync(localOutput, { recursive: true });
    const listResult = await sandbox.commands.run(`find ${JSON.stringify(remoteOutput)} -type f`, { cwd: root });
    let outputBytes = 0, outputFiles = 0;
    for (const line of listResult.stdout.split("\n").filter(Boolean)) {
      if (++outputFiles > env.maxFiles) throw new Error("build_output_too_many_files");
      const remoteFile = line.trim();
      const rel = relative(remoteOutput, remoteFile).split(sep).join("/");
      const localFile = join(localOutput, rel);
      if (!remoteFile.startsWith(`${remoteOutput}/`) || rel.startsWith("..") || rel.includes("\\")) throw new Error("invalid_build_output_path");
      mkdirSync(resolve(localFile, ".."), { recursive: true });
      const content = await sandbox.files.read(remoteFile, { format: "stream" });
      outputBytes += await writeBoundedBuildFile(content, localFile, env.maxExtractedBytes - outputBytes);
    }
    let serverBundle: ServerBundle | undefined;
    if (manifest) {
      const serverRoot = `${remoteRoot}/${manifest.server.rootDirectory}`;
      const serverLocal = join(workspace, manifest.server.rootDirectory);
      if (!existsSync(join(serverLocal, "package.json"))) throw new Error("server_package_json_missing");
      await run(manifest.server.installCommand ?? defaultInstallCommand(serverLocal), "server_install_failed", serverRoot);
      if (manifest.server.buildCommand) await run(manifest.server.buildCommand, "server_build_failed", serverRoot);
      await run(existsSync(join(serverLocal, "pnpm-lock.yaml")) ? "pnpm prune --prod" : "npm prune --omit=dev --ignore-scripts", "server_prune_failed", serverRoot);
      const remoteBundle = "/tmp/flumen-server.tar.gz";
      await run(`tar --hard-dereference --exclude=.git --exclude=.env --exclude=.env.* -czf ${remoteBundle} -C ${shellQuote(serverRoot)} .`, "server_package_failed", serverRoot);
      const path = join(workspace, "server.tar.gz");
      const body = await sandbox.files.read(remoteBundle, { format: "stream" });
      await writeBoundedBuildFile(body, path, Math.min(env.maxArchiveBytes, 512 * 1024 * 1024), "server_bundle_too_large");
      serverBundle = { path, sha256: await sha256File(path), settings: manifest.server };
    }
    return { outputRoot: localOutput, serverBundle };
  } finally {
    await sandbox.kill();
  }
}

function shellQuote(value: string) { return "\'" + value.replaceAll("\'", "\'\\\'\'") + "\'"; }

export async function buildSourceArchive(
  sourceZip: string,
  temp: string,
  settings: GamesUploadProjectSettings | null,
) {
  const log: string[] = [];
  const workspace = join(temp, "workspace");
  mkdirSync(workspace);
  await extractZipArchive(sourceZip, workspace, { requireIndex: false });
  let outputRoot: string;
  let serverBundle: ServerBundle | undefined;
  try {
    let manifest: GameProjectManifest | undefined;
    if (existsSync(join(workspace, "flumen.json"))) {
      manifest = parseGameManifest(JSON.parse(await readFile(join(workspace, "flumen.json"), "utf8")));
      if (!env.runtimeEnabled) throw new Error("runtime_disabled");
      settings = manifest.client;
    }
    if (settings) {
      projectPath(settings.rootDirectory, "."); projectPath(settings.outputDirectory, "dist");
    }
    if (env.e2bApiKey && env.e2bCreatorBuildTemplateId) {
      ({ outputRoot, serverBundle } = await runE2bBuild(workspace, settings, log, manifest));
    } else {
      if (env.nodeEnv === "production" || manifest) throw new Error("e2b_required_for_source_build");
      outputRoot = await runLocalBuild(workspace, settings, log);
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : "build_failed";
    throw new SourceBuildError(code, truncateBuildLog(log.join("\n")));
  }
  const artifactPath = join(temp, "artifact.zip");
  await zipDirectory(outputRoot, artifactPath);
  return {
    artifactPath,
    serverBundle,
    sha256: await sha256File(artifactPath),
    buildLog: truncateBuildLog(log.join("\n")),
  };
}
