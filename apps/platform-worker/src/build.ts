import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, openAsBlob, statSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Sandbox as BuildSandbox } from "@e2b/code-interpreter";
import { BuildReporter, type BuildObserver } from "./build-events.js";
import { UNPACK_SOURCE, PACK_RESULT, BUILD_COMMAND } from "./build-archives.js";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";
import type { GamesUploadProjectSettings } from "@flumen/platform-db";
import { parseGameManifest, projectPath, createBuildPlan, findProjectManifest, type GameProjectManifest } from "@flumen/shared";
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

async function buildPlan(root: string, settings: GamesUploadProjectSettings | null) {
  if (!existsSync(join(root, "package.json"))) throw new Error("package_json_missing");
  return createBuildPlan(await readdir(root), JSON.parse(await readFile(join(root, "package.json"), "utf8")), settings ?? {});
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

async function zipDirectory(root: string, destination: string, requireIndex = true) {
  const files: { source: string; name: string }[] = [];
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path);
      else files.push({ source: path, name: relative(root, path).split(sep).join("/") });
    }
  }
  await visit(root);
  if (requireIndex && !files.some((file) => file.name === "index.html")) throw new Error("build_output_missing_index");
  const zip = new yazl.ZipFile();
  for (const file of files) zip.addFile(file.source, file.name, { mtime: new Date("1980-01-01T00:00:00Z"), mode: 0o644 });
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(destination));
  return { files: files.length, bytes: files.reduce((sum, file) => sum + statSync(file.source).size, 0) };
}

async function runLocalBuild(workspace: string, settings: GamesUploadProjectSettings | null, log: string[], reporter: BuildReporter) {
  const root = settings?.rootDirectory ? join(workspace, settings.rootDirectory) : workspace;
  if (!existsSync(join(root, "package.json"))) throw new Error("package_json_missing");
  const plan = await buildPlan(root, settings); reporter.progress.buildPlan = plan;
  const install = plan.installCommand, build = plan.buildCommand;
  const installCode = await reporter.measure("install", async () => runCommand(root, install, log));
  if (installCode !== 0) throw new Error("install_failed");
  const buildCode = await reporter.measure("compile", async () => runCommand(root, build, log));
  if (buildCode !== 0) throw new Error("build_failed");
  const outputDir = plan.outputDirectory;
  const outputRoot = join(root, outputDir);
  if (!existsSync(outputRoot) || !statSync(outputRoot).isDirectory()) throw new Error("build_output_missing");
  return outputRoot;
}

export async function runE2bBuild(workspace: string, settings: GamesUploadProjectSettings | null, log: string[], manifest?: GameProjectManifest,
  options: { source?: { archive: string; files: number; bytes: number; normalizedPrefix: string }; onProgress?: BuildObserver; reporter?: BuildReporter; sandboxFactory?: () => Promise<BuildSandbox>; fetcher?: typeof fetch } = {}) {
  if (!options.sandboxFactory && (!env.e2bApiKey || !env.e2bCreatorBuildTemplateId)) throw new Error("e2b_not_configured");
  const reporter = options.reporter ?? new BuildReporter(log, options.onProgress);
  const localRoot = settings?.rootDirectory ? join(workspace, settings.rootDirectory) : workspace;
  const plan = await buildPlan(localRoot, settings); reporter.progress.buildPlan = plan;
  const sandbox = await reporter.measure("sandbox_create", async () => {
    if (options.sandboxFactory) return options.sandboxFactory();
    const { Sandbox } = await import("@e2b/code-interpreter");
    return Sandbox.create(env.e2bCreatorBuildTemplateId, { apiKey: env.e2bApiKey, timeoutMs: env.e2bSandboxTimeoutMs });
  });
  try {
    const remoteRoot = "/home/user/project";
    const root = settings?.rootDirectory ? `${remoteRoot}/${settings.rootDirectory}` : remoteRoot;
    const sourceArchive = options.source?.archive ?? join(workspace, "..", "sandbox-input.zip");
    const sourceMetrics = await reporter.measure("input_archive", async () => options.source ?? zipDirectory(workspace, sourceArchive, false));
    Object.assign(reporter.progress, { sourceFiles: sourceMetrics.files, sourceBytes: sourceMetrics.bytes });
    const checksum = await sha256File(sourceArchive);
    const remoteArchive = "/tmp/flumen-source.zip";
    await sandbox.commands.run(`mkdir -p ${shellQuote(remoteRoot)}`);
    await reporter.measure("source_transfer", async () => {
      // SDK files.write converts every stream into an in-memory Blob. Use its
      // supported multipart endpoint with a disk-backed Blob to bound worker memory.
      const form = new FormData();
      form.append("file", await openAsBlob(sourceArchive, { type: "application/zip" }), remoteArchive);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), env.archiveDownloadTimeoutMs);
      try {
        const response = await (options.fetcher ?? fetch)(await sandbox.uploadUrl(remoteArchive), {
          method: "POST", body: form, signal: controller.signal, redirect: "error",
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error("source_transfer_failed");
      } catch { throw new Error(controller.signal.aborted ? "source_transfer_timeout" : "source_transfer_failed"); }
      finally { clearTimeout(timer); }
    });
    const run = async (command: string, failureCode: string, cwd = root, stream = true) => {
      try {
        const boundedCommand = stream ? `python3 -c ${shellQuote(BUILD_COMMAND)} ${shellQuote(command)}` : command;
        const result = await sandbox.commands.run(boundedCommand, { cwd, timeoutMs: env.e2bSandboxTimeoutMs,
          ...(stream ? { onStdout: (text: string) => reporter.output(text), onStderr: (text: string) => reporter.output(text) } : {}) });
        if (result.exitCode !== 0) { if (!stream) reporter.append(result.stderr); throw new Error(failureCode); }
        return result;
      } catch (error) { if (!stream && typeof (error as { stderr?: unknown }).stderr === "string") reporter.append((error as { stderr: string }).stderr); throw new Error(failureCode); }
    };
    const python = (script: string, args: string[]) => `python3 -c ${shellQuote(script)} ${args.map(shellQuote).join(" ")}`;
    await reporter.measure("unpack_source", () => run(python(UNPACK_SOURCE, [remoteArchive, remoteRoot, checksum, String(env.maxFiles), String(env.maxExtractedBytes), options.source?.normalizedPrefix ?? ""]), "source_unpack_failed", remoteRoot, false));
    const install = plan.installCommand, build = plan.buildCommand;
    if (manifest) await run("node -e \"if(process.versions.node.split('.')[0]!=='24'||process.platform!=='linux'||process.arch!=='x64')process.exit(1)\"", "server_build_environment_must_be_node24_linux_amd64");
    await reporter.measure("install", () => run(install, "install_failed"));
    await reporter.measure("compile", () => run(build, "build_failed"));
    const outputDir = plan.outputDirectory;
    const remoteOutput = `${root}/${outputDir}`;
    const remoteResult = "/tmp/flumen-client.zip";
    const result = await reporter.measure("package_result", () => run(python(PACK_RESULT, [remoteOutput, remoteResult, String(env.maxFiles), String(env.maxExtractedBytes)]), "build_output_package_failed", root, false));
    const resultMetrics = JSON.parse(result.stdout.trim()) as { files: number; bytes: number; sha256: string };
    if (!Number.isSafeInteger(resultMetrics.files) || !Number.isSafeInteger(resultMetrics.bytes) || resultMetrics.files < 0 || resultMetrics.bytes < 0 || resultMetrics.files > env.maxFiles || resultMetrics.bytes > env.maxExtractedBytes || !/^[a-f0-9]{64}$/.test(resultMetrics.sha256)) throw new Error("invalid_build_output_metrics");
    Object.assign(reporter.progress, { resultFiles: resultMetrics.files, resultBytes: resultMetrics.bytes });
    const resultArchive = join(workspace, "..", "sandbox-output.zip");
    await reporter.measure("result_transfer", async () => {
      const body = await sandbox.files.read(remoteResult, { format: "stream", requestTimeoutMs: env.archiveDownloadTimeoutMs });
      await writeBoundedBuildFile(body, resultArchive, env.maxArchiveBytes);
      if (await sha256File(resultArchive) !== resultMetrics.sha256) throw new Error("build_output_checksum_mismatch");
    });
    const localOutput = join(workspace, "..", "build-output");
    mkdirSync(localOutput);
    const observed = await reporter.measure("extract_result", () => extractZipArchive(resultArchive, localOutput));
    if (observed.files !== resultMetrics.files || observed.bytes !== resultMetrics.bytes) throw new Error("build_output_metrics_mismatch");
    let serverBundle: ServerBundle | undefined;
    if (manifest) {
      const serverRoot = `${remoteRoot}/${manifest.server.rootDirectory}`;
      const serverLocal = join(workspace, manifest.server.rootDirectory);
      if (!existsSync(join(serverLocal, "package.json"))) throw new Error("server_package_json_missing");
      const serverPlan = await buildPlan(serverLocal, { ...manifest.server, buildCommand: manifest.server.buildCommand ?? "true" });
      await reporter.measure("server_install", () => run(serverPlan.installCommand, "server_install_failed", serverRoot));
      if (manifest.server.buildCommand) await reporter.measure("server_compile", () => run(manifest.server.buildCommand!, "server_build_failed", serverRoot));
      await reporter.measure("server_prune", () => run(serverPlan.packageManager === "pnpm" ? "pnpm prune --prod" : serverPlan.packageManager === "bun" ? serverPlan.installCommand + " --production" : "npm prune --omit=dev --ignore-scripts", "server_prune_failed", serverRoot));
      const remoteBundle = "/tmp/flumen-server.tar.gz";
      await reporter.measure("server_package", () => run(`tar --hard-dereference --exclude=.git --exclude=.env --exclude=.env.* -czf ${remoteBundle} -C ${shellQuote(serverRoot)} .`, "server_package_failed", serverRoot));
      const path = join(workspace, "server.tar.gz");
      await reporter.measure("server_transfer", async () => {
        const body = await sandbox.files.read(remoteBundle, { format: "stream", requestTimeoutMs: env.archiveDownloadTimeoutMs });
        await writeBoundedBuildFile(body, path, Math.min(env.maxArchiveBytes, 512 * 1024 * 1024), "server_bundle_too_large");
      });
      serverBundle = { path, sha256: await sha256File(path), settings: manifest.server };
    }
    return { outputRoot: localOutput, serverBundle };
  } finally {
    try { await sandbox.kill({ requestTimeoutMs: 10_000 }); }
    catch {
      // Artifact validity does not depend on a cleanup RPC. The sandbox also has
      // the lifetime limit passed at creation; never mask the build's outcome.
      reporter.append("\n[warning] sandbox cleanup was not confirmed; its configured lifetime limit still applies\n");
      await reporter.flush();
    }
  }
}

function shellQuote(value: string) { return "\'" + value.replaceAll("\'", "\'\\\'\'") + "\'"; }

export async function buildSourceArchive(
  sourceZip: string,
  temp: string,
  settings: GamesUploadProjectSettings | null,
  onProgress?: BuildObserver,
) {
  const log: string[] = [];
  const reporter = new BuildReporter(log, onProgress);
  const workspace = join(temp, "workspace");
  mkdirSync(workspace);
  const sourceMetadata = await reporter.measure("inspect_source", () => extractZipArchive(sourceZip, workspace, { requireIndex: false }));
  let outputRoot: string;
  let serverBundle: ServerBundle | undefined;
  try {
    let manifest: GameProjectManifest | undefined;
    const manifestName = findProjectManifest(await readdir(workspace));
    if (manifestName) {
      manifest = parseGameManifest(JSON.parse(await readFile(join(workspace, manifestName), "utf8")));
      if (!env.runtimeEnabled) throw new Error("runtime_disabled");
      settings = manifest.client;
    }
    if (settings) {
      projectPath(settings.rootDirectory, "."); projectPath(settings.outputDirectory, "dist");
    }
    if (env.e2bApiKey && env.e2bCreatorBuildTemplateId) {
      ({ outputRoot, serverBundle } = await runE2bBuild(workspace, settings, log, manifest, { onProgress, reporter, source: { archive: sourceZip, ...sourceMetadata } }));
    } else {
      if (env.nodeEnv === "production" || manifest) throw new Error("e2b_required_for_source_build");
      outputRoot = await runLocalBuild(workspace, settings, log, reporter);
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : "build_failed";
    throw new SourceBuildError(code, truncateBuildLog(log.join("\n")));
  }
  const artifactPath = join(temp, "artifact.zip");
  await reporter.measure("package_artifact", () => zipDirectory(outputRoot, artifactPath));
  return {
    artifactPath,
    serverBundle,
    sha256: await sha256File(artifactPath),
    buildLog: truncateBuildLog(log.join("\n")),
  };
}
