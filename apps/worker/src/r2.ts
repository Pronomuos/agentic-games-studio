import {
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  cpSync,
  createReadStream,
  mkdirSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { releaseArtifactPrefix, releaseArtifactUrl } from "@flumen/shared";
import { env } from "./env.js";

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

function walkDir(dir: string, base = dir): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...walkDir(full, base));
    } else {
      files.push(full);
    }
  }
  return files;
}

export async function uploadDistToR2(
  distPath: string,
  releaseId: string,
): Promise<string> {
  const prefix = releaseArtifactPrefix(releaseId);
  const publicUrl = releaseArtifactUrl(env.r2PublicBase, releaseId);
  const client = getClient();

  if (!client) {
    const dest = join(env.localReleasesRoot, releaseId);
    mkdirSync(dest, { recursive: true });
    cpSync(distPath, dest, { recursive: true });
    console.warn("[r2] copied to local releases", dest);
    return publicUrl;
  }

  const files = walkDir(distPath);
  for (const file of files) {
    const key = `${prefix}/${file.slice(distPath.length + 1).replace(/\\/g, "/")}`;
    await client.send(
      new PutObjectCommand({
        Bucket: env.r2Bucket,
        Key: key,
        Body: createReadStream(file),
      }),
    );
  }

  return publicUrl;
}
