import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";

export type ObjectStorageConfig = {
  releaseStorage: string;
  r2AccountId: string; r2AccessKeyId: string; r2SecretAccessKey: string;
  gcsAccessKeyId?: string; gcsSecretAccessKey?: string;
};
export const usesObjectStorage = (kind: string) => kind === "r2" || kind === "gcs";

/** GCS XML interoperability keeps existing archive uploads and presigned PUTs. */
export function objectStorageOptions(env: ObjectStorageConfig): S3ClientConfig {
  if (!usesObjectStorage(env.releaseStorage)) throw new Error("invalid_object_storage_provider");
  return {
    region: "auto",
    endpoint: env.releaseStorage === "gcs" ? "https://storage.googleapis.com" : `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    forcePathStyle: env.releaseStorage === "gcs",
    requestHandler: { connectionTimeout: 10_000, socketTimeout: 30_000 },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: env.releaseStorage === "gcs"
      ? { accessKeyId: env.gcsAccessKeyId ?? "", secretAccessKey: env.gcsSecretAccessKey ?? "" }
      : { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
  };
}
export function createObjectStorageClient(env: ObjectStorageConfig) { return new S3Client(objectStorageOptions(env)); }
export function assertObjectStorageConfigured(env: ObjectStorageConfig) {
  if (!usesObjectStorage(env.releaseStorage)) throw new Error("Production requires PLATFORM_RELEASE_STORAGE=r2 or gcs (game artifacts are not stored on Docker volumes)");
  if (env.releaseStorage === "gcs") {
    if (!env.gcsAccessKeyId || !env.gcsSecretAccessKey) throw new Error("GCS HMAC credentials (GCS_ACCESS_KEY_ID, GCS_SECRET_ACCESS_KEY) are required in production");
  } else if (!env.r2AccountId || !env.r2AccessKeyId || !env.r2SecretAccessKey) {
    throw new Error("R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are required in production");
  }
}
