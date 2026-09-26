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

const CHUNK_SIZE = 480_000;

export async function uploadSessionExportToSandbox(
  session: SandboxSession,
  data: Buffer,
): Promise<string> {
  const remoteB64 = "/tmp/flumen-opencode-session.b64";
  const remoteJson = "/tmp/flumen-opencode-session.json";
  const encoded = data.toString("base64");
  await runCommand(session, `rm -f ${remoteB64} ${remoteJson}`, 30_000);
  for (let offset = 0; offset < encoded.length; offset += CHUNK_SIZE) {
    const chunk = encoded.slice(offset, offset + CHUNK_SIZE).replace(/'/g, "'\\''");
    const result = await runCommand(
      session,
      `printf '%s' '${chunk}' >> ${remoteB64}`,
      120_000,
    );
    if (result.exitCode !== 0) {
      throw new Error(`Failed to upload OpenCode session: ${result.stderr.slice(-300)}`);
    }
  }
  const decoded = await runCommand(
    session,
    `base64 -d ${remoteB64} > ${remoteJson}`,
    120_000,
  );
  if (decoded.exitCode !== 0) {
    throw new Error(`Failed to decode OpenCode session: ${decoded.stderr.slice(-300)}`);
  }
  return remoteJson;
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
