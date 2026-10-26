import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Bound both bytes and network silence while receiving untrusted sandbox output. */
export async function writeBoundedBuildFile(stream: ReadableStream<Uint8Array>, path: string, maxBytes: number, errorCode = "build_output_too_large", options: { idleMs?: number; timeoutMs?: number } = {}) {
  let bytes = 0, created = false;
  const controller = new AbortController();
  const abort = () => controller.abort(new Error("build_output_download_timeout"));
  let idle: ReturnType<typeof setTimeout>;
  const touch = () => { clearTimeout(idle); idle = setTimeout(abort, options.idleMs ?? 30_000); };
  const total = setTimeout(abort, options.timeoutMs ?? 600_000);
  const output = createWriteStream(path, { flags: "wx" }); output.once("open", () => { created = true; });
  const meter = new Transform({ transform(chunk: Buffer, _encoding, done) {
    bytes += chunk.length; touch();
    done(bytes > maxBytes ? new Error(errorCode) : null, chunk);
  } });
  touch();
  try {
    await pipeline(Readable.fromWeb(stream as import("node:stream/web").ReadableStream<Uint8Array>), meter, output, { signal: controller.signal });
    return bytes;
  } catch (error) {
    if (created) await rm(path, { force: true });
    throw controller.signal.aborted ? controller.signal.reason : error;
  } finally { clearTimeout(idle!); clearTimeout(total); }
}
