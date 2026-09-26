import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  cpSync,
  createReadStream,
  mkdirSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { releaseArtifactPrefix, releaseArtifactUrl } from "@flumen/shared";
import { env } from "../env.js";
import { getObjectStorageClient } from "./client.js";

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
  const client = getObjectStorageClient();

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
