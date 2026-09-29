import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { builderSessionExportKey } from "@flumen/shared";
import { env } from "../env.js";
import type { SandboxSession } from "../sandbox/e2b.js";
import { runCommand } from "../sandbox/e2b.js";
import { getObjectStorageClient } from "./client.js";

function localPath(gameId: string): string {
  return join(env.localReleasesRoot, ".sessions", gameId, "builder-session.json");
}

export async function readBuilderSessionExport(gameId: string): Promise<Buffer | null> {
  const client = getObjectStorageClient();
  if (!client) {
    const path = localPath(gameId);
    return existsSync(path) ? readFileSync(path) : null;
  }
  const key = builderSessionExportKey(gameId);
  try {
    await client.send(new HeadObjectCommand({ Bucket: env.r2Bucket, Key: key }));
    const object = await client.send(
      new GetObjectCommand({ Bucket: env.r2Bucket, Key: key }),
    );
    if (!object.Body) return null;
    return Buffer.from(await object.Body.transformToByteArray());
  } catch {
    return null;
  }
}

export async function writeBuilderSessionExport(gameId: string, data: Buffer) {
  const client = getObjectStorageClient();
  const key = builderSessionExportKey(gameId);
  if (!client) {
    const path = localPath(gameId);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    return key;
  }
  await client.send(
    new PutObjectCommand({
      Bucket: env.r2Bucket,
      Key: key,
      Body: data,
      ContentType: "application/json",
    }),
  );
  return key;
}

export async function uploadSessionExportToSandbox(
  session: SandboxSession,
  data: Buffer,
): Promise<string> {
  const remoteJson = "/home/user/.flumen-opencode-session.json";
  // Do not embed exports in a shell command: realistic OpenCode histories are
  // large enough to exceed the sandbox process argument limit. The E2B file
  // API streams the payload without exposing it to a shell or command line.
  const written = await session.sandbox.files.write(
    remoteJson,
    Uint8Array.from(data).buffer,
  );
  return written.path;
}

export async function exportSessionFromSandbox(
  session: SandboxSession,
  sessionId: string,
): Promise<Buffer> {
  const result = await runCommand(
    session,
    `opencode export '${sessionId.replace(/'/g, "'\\''")}' | base64 -w0`,
    180_000,
  );
  if (result.exitCode !== 0 || !result.stdout.trim()) {
    throw new Error(`OpenCode session export failed: ${result.stderr.slice(-500)}`);
  }
  return Buffer.from(result.stdout.trim(), "base64");
}
