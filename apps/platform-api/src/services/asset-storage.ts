import { createObjectStorageClient } from "@flumen/platform-publish";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Readable } from "node:stream";
import { AssetCache } from "../asset-cache.js";
import { env } from "../env.js";

let client: S3Client | undefined;
const cache = new AssetCache(env.assetCacheBytes);
/** The caller must verify preview grants or public visibility before every call. */
export async function readStoredAsset(bucket: string, key: string, range?: string) {
  client ??= createObjectStorageClient(env);
  return cache.read(bucket, key, range, async () => {
    const object = await client!.send(new GetObjectCommand({ Bucket: bucket, Key: key, ...(range ? { Range: range } : {}) }));
    if (!(object.Body instanceof Readable)) throw new Error("asset_body_missing");
    return { body: object.Body, length: object.ContentLength, contentType: object.ContentType, contentRange: object.ContentRange, encoding: object.ContentEncoding };
  });
}
