import { Readable } from "node:stream";

export type StoredAsset = {
  body: Readable;
  length?: number;
  contentType?: string;
  encoding?: string;
  contentRange?: string;
};
type Entry = Omit<StoredAsset, "body"> & { bytes: Buffer; expires: number };

/** Process-local, bounded LRU of immutable objects. Call only AFTER authorization.
 * Stream misses immediately; retain a copy only after a complete, successful read.
 * Uploads and releases use different bucket-qualified keys. No credentials are cached.
 */
export class AssetCache {
  private entries = new Map<string, Entry>();
  private bytes = 0;
  private pendingBytes = 0;
  constructor(private maxBytes: number, private maxEntryBytes = 8 * 1024 * 1024,
    private maxPendingBytes = 32 * 1024 * 1024, private ttlMs = 10 * 60 * 1000,
    private maxEntries = 2048, private now = Date.now) {}

  get usage() { return { bytes: this.bytes, pendingBytes: this.pendingBytes, entries: this.entries.size }; }
  private remove(key: string) {
    const entry = this.entries.get(key);
    if (entry) { this.bytes -= entry.bytes.length; this.entries.delete(key); }
  }
  private put(key: string, entry: Entry) {
    this.remove(key);
    while (this.entries.size && (this.bytes + entry.bytes.length > this.maxBytes || this.entries.size >= this.maxEntries)) {
      this.remove(this.entries.keys().next().value!);
    }
    this.entries.set(key, entry); this.bytes += entry.bytes.length;
  }

  async read(bucket: string, key: string, range: string | undefined, load: () => Promise<StoredAsset>) {
    // Only versioned, immutable build/release paths may outlive an origin request.
    const immutable = /^(?:drafts\/game_[a-f0-9]+\/[1-9]\d*\/build\/|games\/game_[a-f0-9]+\/[1-9]\d*\/|releases\/rel_[a-zA-Z0-9_-]+\/)/.test(key);
    const enabled = immutable && this.maxBytes > 0;
    const cacheKey = JSON.stringify([bucket, key]);
    const entry = enabled ? this.entries.get(cacheKey) : undefined;
    if (entry && entry.expires <= this.now()) this.remove(cacheKey);
    else if (entry && !range) {
      this.entries.delete(cacheKey); this.entries.set(cacheKey, entry);
      return { body: Readable.from([entry.bytes]), length: entry.bytes.length, contentType: entry.contentType, encoding: entry.encoding, cache: "hit" };
    }
    // Ranges go to the origin, avoiding representation/range ambiguity and partial cache entries.
    const asset = await load();
    if (!enabled || range || asset.contentRange || !Number.isSafeInteger(asset.length) || asset.length! > Math.min(this.maxEntryBytes, this.maxBytes)) {
      return { ...asset, cache: "bypass" };
    }
    const cache = this, source = asset.body, expected = asset.length!;
    async function* capture() {
      let reserved = 0, received = 0, collecting = true;
      let chunks: Buffer[] = [];
      const discard = () => { cache.pendingBytes -= reserved; reserved = 0; chunks = []; collecting = false; };
      try {
        for await (const chunk of source) {
          const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          received += data.length;
          if (collecting) {
            if (received > expected || received > cache.maxEntryBytes || cache.pendingBytes + data.length > cache.maxPendingBytes) discard();
            else { chunks.push(Buffer.from(data)); reserved += data.length; cache.pendingBytes += data.length; }
          }
          yield data;
        }
        if (collecting && received === expected) cache.put(cacheKey, {
          bytes: Buffer.concat(chunks, received), expires: cache.now() + cache.ttlMs,
          contentType: asset.contentType, encoding: asset.encoding,
        });
      } finally { discard(); source.destroy(); }
    }
    const body = Readable.from(capture());
    body.once("close", () => source.destroy());
    return { ...asset, body, cache: "miss" };
  }
}

