import { S3Client } from "@aws-sdk/client-s3";
import { env } from "../env.js";

let client: S3Client | null | undefined;

export function getObjectStorageClient(): S3Client | null {
  if (env.releaseStorage === "local") return null;
  if (!env.r2AccountId || !env.r2AccessKeyId || !env.r2SecretAccessKey) {
    throw new Error("R2 storage selected but credentials are incomplete");
  }
  if (!client) {
    client = new S3Client({
      region: "auto",
      endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: env.r2AccessKeyId,
        secretAccessKey: env.r2SecretAccessKey,
      },
    });
  }
  return client;
}
