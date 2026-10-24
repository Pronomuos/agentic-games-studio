import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

/** Bound bytes while receiving untrusted sandbox output, before buffering it in the worker. */
export async function writeBoundedBuildFile(stream: ReadableStream<Uint8Array>, path: string, maxBytes: number, errorCode = "build_output_too_large") {
  const reader = stream.getReader();
  let bytes = 0;
  async function* chunks() {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        bytes += value.byteLength;
        if (bytes > maxBytes) throw new Error(errorCode);
        yield value;
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
  await pipeline(chunks(), createWriteStream(path, { flags: "wx" }));
  return bytes;
}
