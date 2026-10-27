import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";

export type ObjectStorageConfig = {
  releaseStorage: string;
  r2AccountId: string; r2AccessKeyId: string; r2SecretAccessKey: string;
  legacyR2UploadBucket?: string; legacyR2ReleaseBucket?: string;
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
  }
  if ((env.releaseStorage === "r2" || env.legacyR2UploadBucket || env.legacyR2ReleaseBucket) && (!env.r2AccountId || !env.r2AccessKeyId || !env.r2SecretAccessKey)) {
    throw new Error("R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are required in production");
  }
}

const legacyClients = new WeakMap<ObjectStorageConfig, S3Client>();
export function legacyObjectStorageClient(env: ObjectStorageConfig) {
  if (env.releaseStorage !== "gcs" || (!env.legacyR2UploadBucket && !env.legacyR2ReleaseBucket)) return undefined;
  let legacy = legacyClients.get(env);
  if (!legacy) { legacy = createObjectStorageClient({ ...env, releaseStorage: "r2" }); legacyClients.set(env, legacy); }
  return legacy;
}
/** Honor presigned R2 archive PUTs issued before migration; never fall back for served game files. */
export async function readUploadArchiveHead(env: ObjectStorageConfig & { uploadBucket: string; legacyR2UploadBucket?: string }, primary: S3Client, key: string) {
  const { HeadObjectCommand } = await import("@aws-sdk/client-s3");
  try { return { client: primary, bucket: env.uploadBucket, head: await primary.send(new HeadObjectCommand({ Bucket: env.uploadBucket, Key: key })) }; }
  catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404
      || env.releaseStorage !== "gcs" || !env.legacyR2UploadBucket
      || !/^uploads\/game_[a-f0-9]+\/[1-9][0-9]*\/(source|artifact)\.zip$/.test(key)) throw error;
    const legacy = legacyObjectStorageClient(env)!;
    return { client: legacy, bucket: env.legacyR2UploadBucket, head: await legacy.send(new HeadObjectCommand({ Bucket: env.legacyR2UploadBucket, Key: key })) };
  }
}
