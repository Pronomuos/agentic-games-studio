import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { execFileSync, execSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";
import { tmpdir } from "node:os";
import type { GameEngine } from "@flumen/shared";
import { gameWorkspaceArchiveKey } from "@flumen/shared";
import { env } from "../env.js";
import type { SandboxSession } from "../sandbox/e2b.js";
import { runCommand } from "../sandbox/e2b.js";
import { sandboxTemplateRoot, sandboxWorkspace } from "../sandbox/paths.js";
import { getObjectStorageClient } from "./client.js";

function localArchivePath(gameId: string): string {
  const root = join(dirname(env.localReleasesRoot), "sources", gameId);
  return join(root, "workspace.tar.gz");
}

function isMissingObject(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const value = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return value.name === "NotFound"
    || value.name === "NoSuchKey"
    || value.$metadata?.httpStatusCode === 404;
}

async function readArchiveBytes(gameId: string): Promise<Buffer | null> {
  const client = getObjectStorageClient();
  const key = gameWorkspaceArchiveKey(gameId);

  if (!client) {
    const path = localArchivePath(gameId);
    if (!existsSync(path)) {
      return null;
    }
    return readFileSync(path);
  }

  try {
    const res = await client.send(
      new HeadObjectCommand({ Bucket: env.r2Bucket, Key: key }),
    );
    if (!res.ContentLength) {
      return null;
    }
    const obj = await client.send(
      new GetObjectCommand({ Bucket: env.r2Bucket, Key: key }),
    );
    const body = obj.Body;
    if (!body) {
      return null;
    }
    return Buffer.from(await body.transformToByteArray());
  } catch (error) {
    if (isMissingObject(error)) return null;
    throw error;
  }
}

export async function hasGameWorkspaceArchive(gameId: string): Promise<boolean> {
  const client = getObjectStorageClient();
  const key = gameWorkspaceArchiveKey(gameId);

  if (!client) {
    return existsSync(localArchivePath(gameId));
  }

  try {
    await client.send(
      new HeadObjectCommand({ Bucket: env.r2Bucket, Key: key }),
    );
    return true;
  } catch (error) {
    if (isMissingObject(error)) return false;
    throw error;
  }
}

async function writeArchiveBytes(gameId: string, tarball: Buffer): Promise<void> {
  const client = getObjectStorageClient();
  const key = gameWorkspaceArchiveKey(gameId);

  if (!client) {
    const path = localArchivePath(gameId);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, tarball);
    console.info("[workspace] saved local archive", path);
    return;
  }

  await client.send(
    new PutObjectCommand({
      Bucket: env.r2Bucket,
      Key: key,
      Body: tarball,
      ContentType: "application/gzip",
    }),
  );
  console.info("[workspace] saved R2 archive", key);
}

const TAR_EXCLUDES =
  "--exclude=node_modules --exclude=dist --exclude=.git --exclude=.opencode --exclude=.turbo --exclude=.env --exclude=.env.* --exclude=credentials.* --exclude=secrets.*";

export async function exportWorkspaceTarballFromSandbox(
  session: SandboxSession,
): Promise<Buffer> {
  const ws = sandboxWorkspace();
  const result = await runCommand(
    session,
    `cd ${ws} && tar cz ${TAR_EXCLUDES} - . | base64 -w0`,
    180_000,
  );
  if (result.exitCode !== 0) {
    throw new Error(
      `Failed to export workspace: ${result.stderr.slice(-400)}`,
    );
  }
  const b64 = result.stdout.trim();
  if (!b64) {
    throw new Error("Empty workspace export");
  }
  return Buffer.from(b64, "base64");
}

export async function saveGameWorkspaceFromSandbox(
  session: SandboxSession,
  gameId: string,
): Promise<void> {
  const tarball = await exportWorkspaceTarballFromSandbox(session);
  await writeArchiveBytes(gameId, tarball);
}

export async function saveGameWorkspaceFromHostDir(
  workspaceDir: string,
  gameId: string,
): Promise<void> {
  const tmp = `/tmp/flumen-ws-export-${gameId}.tar.gz`;
  execSync(
    `tar cz ${TAR_EXCLUDES} -f ${JSON.stringify(tmp)} -C ${JSON.stringify(workspaceDir)} .`,
    { stdio: "pipe" },
  );
  const tarball = readFileSync(tmp);
  rmSync(tmp, { force: true });
  await writeArchiveBytes(gameId, tarball);
}

export function createWorkspaceTarballFromHostDir(workspaceDir: string): Buffer {
  const tempDir = mkdtempSync(join(tmpdir(), "flumen-ws-pack-"));
  const archive = join(tempDir, "workspace.tar.gz");
  try {
    execFileSync("tar", [
      "czf",
      archive,
      "--exclude=node_modules",
      "--exclude=dist",
      "--exclude=.git",
      "--exclude=.opencode",
      "--exclude=.turbo",
      "--exclude=.env",
      "--exclude=.env.*",
      "--exclude=credentials.*",
      "--exclude=secrets.*",
      "-C",
      workspaceDir,
      ".",
    ]);
    return readFileSync(archive);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

const B64_CHUNK = 480_000;

export async function uploadWorkspaceTarballToSandbox(
  session: SandboxSession,
  tarball: Buffer,
): Promise<void> {
  const remoteB64 = "/tmp/flumen-ws-restore.b64";
  const remoteTgz = "/tmp/flumen-ws-restore.tgz";
  const b64 = tarball.toString("base64");

  await runCommand(session, `rm -f ${remoteB64} ${remoteTgz}`, 60_000);

  for (let i = 0; i < b64.length; i += B64_CHUNK) {
    const chunk = b64.slice(i, i + B64_CHUNK).replace(/'/g, "'\\''");
    const append = await runCommand(
      session,
      `printf '%s' '${chunk}' >> ${remoteB64}`,
      120_000,
    );
    if (append.exitCode !== 0) {
      throw new Error(
        `Failed to upload workspace archive chunk: ${append.stderr.slice(-200)}`,
      );
    }
  }

  const decode = await runCommand(
    session,
    `base64 -d ${remoteB64} > ${remoteTgz}`,
    120_000,
  );
  if (decode.exitCode !== 0) {
    throw new Error(`Failed to decode workspace archive: ${decode.stderr.slice(-200)}`);
  }
}

export async function restoreHostWorkspaceToSandbox(
  session: SandboxSession,
  workspaceDir: string,
): Promise<void> {
  const tarball = createWorkspaceTarballFromHostDir(workspaceDir);
  await uploadWorkspaceTarballToSandbox(session, tarball);
  const ws = sandboxWorkspace();
  const extracted = await runCommand(
    session,
    `cd ${ws} && find . -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null; tar xzf /tmp/flumen-ws-restore.tgz -C ${ws}`,
    180_000,
  );
  if (extracted.exitCode !== 0) {
    throw new Error(`Failed to seed repository workspace: ${extracted.stderr.slice(-400)}`);
  }
}

function validateArchiveEntries(tarballPath: string) {
  const typedEntries = execFileSync("tar", ["tvzf", tarballPath], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  for (const entry of typedEntries) {
    if (!entry.startsWith("-") && !entry.startsWith("d")) {
      throw new Error("Workspace archive contains a link or special file");
    }
  }
  const entries = execFileSync("tar", ["tzf", tarballPath], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  for (const entry of entries) {
    const normalized = entry.replace(/^\.\//, "");
    if (
      entry.startsWith("/") ||
      /^[a-z]:[\\/]/i.test(entry) ||
      normalized.split("/").includes("..") ||
      posix.normalize(normalized).startsWith("../")
    ) {
      throw new Error(`Unsafe workspace archive path: ${entry}`);
    }
  }
}

function stripNonSourceEntries(current: string) {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const full = join(current, entry.name);
    const ignored = [".git", ".opencode", ".turbo", "node_modules", "dist"].includes(entry.name)
      || /^\.env(?:\.|$)/i.test(entry.name)
      || /^(?:credentials?|secrets?)\.(?:json|ya?ml|toml)$/i.test(entry.name);
    if (ignored) {
      rmSync(full, { recursive: true, force: true });
    } else if (entry.isDirectory()) {
      stripNonSourceEntries(full);
    }
  }
}

function assertRegularTree(root: string, current = root) {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const full = join(current, entry.name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || stat.nlink > 1) {
      throw new Error(`Unsafe workspace archive entry: ${full.slice(root.length + 1)}`);
    }
    if (stat.isDirectory()) assertRegularTree(root, full);
  }
}

export function applyWorkspaceTarballToCheckout(tarball: Buffer, checkout: string) {
  const tempDir = mkdtempSync(join(tmpdir(), "flumen-ws-unpack-"));
  const archive = join(tempDir, "workspace.tar.gz");
  const extracted = join(tempDir, "tree");
  try {
    writeFileSync(archive, tarball);
    validateArchiveEntries(archive);
    mkdirSync(extracted);
    execFileSync("tar", ["xzf", archive, "-C", extracted]);
    assertRegularTree(extracted);
    stripNonSourceEntries(extracted);
    for (const entry of readdirSync(checkout)) {
      if (entry !== ".git") rmSync(join(checkout, entry), { recursive: true, force: true });
    }
    for (const entry of readdirSync(extracted)) {
      cpSync(join(extracted, entry), join(checkout, entry), { recursive: true });
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function seedTemplateWorkspace(
  session: SandboxSession,
  engine: GameEngine,
): Promise<void> {
  const ws = sandboxWorkspace();
  const seed = await runCommand(
    session,
    `cd ${ws} && find . -mindepth 1 ! -name 'AGENTS.md' -exec rm -rf {} + 2>/dev/null; cp -r ${sandboxTemplateRoot()}/${engine}/. ${ws}/`,
    180_000,
  );
  if (seed.exitCode !== 0) {
    throw new Error(`${seed.stdout}\n${seed.stderr}`.slice(-500));
  }
}

export async function restoreGameWorkspaceToSandbox(
  session: SandboxSession,
  gameId: string,
): Promise<void> {
  const tarball = await readArchiveBytes(gameId);
  if (!tarball?.length) {
    throw new Error(`No workspace archive for ${gameId}`);
  }

  const ws = sandboxWorkspace();
  await uploadWorkspaceTarballToSandbox(session, tarball);
  const clearAndExtract = await runCommand(
    session,
    `cd ${ws} && find . -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null; tar xzf /tmp/flumen-ws-restore.tgz -C ${ws}`,
    180_000,
  );
  if (clearAndExtract.exitCode !== 0) {
    throw new Error(
      `Failed to restore workspace: ${clearAndExtract.stderr.slice(-400)}`,
    );
  }
  console.info("[workspace] restored", gameWorkspaceArchiveKey(gameId));
}

export async function restoreGameWorkspaceToHostDir(
  gameId: string,
  workspaceDir: string,
): Promise<boolean> {
  const tarball = await readArchiveBytes(gameId);
  if (!tarball?.length) {
    return false;
  }
  rmSync(workspaceDir, { recursive: true, force: true });
  mkdirSync(workspaceDir, { recursive: true });
  applyWorkspaceTarballToCheckout(tarball, workspaceDir);
  console.info("[workspace] restored to", workspaceDir, gameWorkspaceArchiveKey(gameId));
  return true;
}
