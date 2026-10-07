import { cpSync, createReadStream, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { releaseContentHeaders } from "@flumen/shared";
import { env } from "./env.js";

let client: S3Client | null | undefined;
export function storageClient() {
  if (client !== undefined) return client;
  client = env.releaseStorage === "r2" ? new S3Client({
    region: "auto",
    endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
  }) : null;
  return client;
}

function files(root: string, dir = root): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(root, path) : [path];
  });
}

export async function uploadRelease(root: string, releaseId: string) {
  const base = env.playBaseUrl.replace(/\/$/, "");
  const prefix = `releases/${releaseId}`;
  const objectStorage = storageClient();
  if (!objectStorage) {
    const destination = join(env.localReleasesRoot, prefix);
    mkdirSync(destination, { recursive: true });
    cpSync(root, destination, { recursive: true });
    return `${base}/${prefix}/index.html`;
  }
  for (const path of files(root)) {
    const relative = path.slice(root.length + 1).replaceAll("\\", "/");
    const headers = releaseContentHeaders(path);
    await objectStorage.send(new PutObjectCommand({
      Bucket: env.releaseBucket,
      Key: `${prefix}/${relative}`,
      Body: createReadStream(path),
      ContentType: headers.contentType,
      ...(headers.contentEncoding ? { ContentEncoding: headers.contentEncoding } : {}),
      CacheControl: "public, max-age=31536000, immutable",
    }));
  }
  return `${base}/${prefix}/index.html`;
}
