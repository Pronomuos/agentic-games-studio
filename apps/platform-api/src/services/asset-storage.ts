import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Readable } from "node:stream";
import { AssetCache } from "../asset-cache.js";
import { env } from "../env.js";

let client: S3Client | undefined;
const cache = new AssetCache(env.assetCacheBytes);
/** The caller must verify preview grants or public visibility before every call. */
export async function readStoredAsset(bucket: string, key: string, range?: string) {
  client ??= new S3Client({ region: "auto", endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey } });
  return cache.read(bucket, key, range, async () => {
    const object = await client!.send(new GetObjectCommand({ Bucket: bucket, Key: key, ...(range ? { Range: range } : {}) }));
    if (!(object.Body instanceof Readable)) throw new Error("asset_body_missing");
    return { body: object.Body, length: object.ContentLength, contentType: object.ContentType, contentRange: object.ContentRange, encoding: object.ContentEncoding };
  });
}
