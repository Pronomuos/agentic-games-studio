import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { execSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { GameEngine } from "@flumen/shared";
import { gameWorkspaceArchiveKey } from "@flumen/shared";
import { env } from "./env.js";
import type { SandboxSession } from "./sandbox/e2b.js";
import { runCommand } from "./sandbox/e2b.js";
import { sandboxTemplateRoot, sandboxWorkspace } from "./sandbox/paths.js";

function getClient(): S3Client | null {
  if (env.releaseStorage === "local") {
    return null;
  }
  if (!env.r2AccountId || !env.r2AccessKeyId || !env.r2SecretAccessKey) {
    throw new Error("R2 storage selected but credentials are incomplete");
  }
  return new S3Client({
    region: "auto",
    endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: env.r2AccessKeyId,
      secretAccessKey: env.r2SecretAccessKey,
    },
  });
}

function localArchivePath(gameId: string): string {
  const root = join(dirname(env.localReleasesRoot), "sources", gameId);
  return join(root, "workspace.tar.gz");
}

async function readArchiveBytes(gameId: string): Promise<Buffer | null> {
  const client = getClient();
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
  } catch {
    return null;
  }
}

export async function hasGameWorkspaceArchive(gameId: string): Promise<boolean> {
  const client = getClient();
  const key = gameWorkspaceArchiveKey(gameId);

  if (!client) {
    return existsSync(localArchivePath(gameId));
  }

  try {
    await client.send(
      new HeadObjectCommand({ Bucket: env.r2Bucket, Key: key }),
    );
    return true;
  } catch {
    return false;
  }
}

async function writeArchiveBytes(gameId: string, tarball: Buffer): Promise<void> {
  const client = getClient();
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
  "--exclude=node_modules --exclude=dist --exclude=.git --exclude=.opencode";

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

const B64_CHUNK = 480_000;

async function uploadTarballBytesToSandbox(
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
  await uploadTarballBytesToSandbox(session, tarball);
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
  const tmp = `/tmp/flumen-ws-restore-${gameId}.tar.gz`;
  writeFileSync(tmp, tarball);
  rmSync(workspaceDir, { recursive: true, force: true });
  mkdirSync(workspaceDir, { recursive: true });
  execSync(`tar xzf ${JSON.stringify(tmp)} -C ${JSON.stringify(workspaceDir)}`, {
    stdio: "pipe",
  });
  rmSync(tmp, { force: true });
  console.info("[workspace] restored to", workspaceDir, gameWorkspaceArchiveKey(gameId));
  return true;
}
