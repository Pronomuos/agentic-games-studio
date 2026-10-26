import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";

export class ArchiveDownloadError extends Error {
  constructor(readonly code: string, message: string, readonly retryable = true) { super(message); }
}
type Options = {
  maxBytes: number; idleTimeoutMs: number; timeoutMs: number; attempts?: number;
  onEvent?: (event: { attempt: number; phase: "start" | "retry" | "complete"; bytes?: number; code?: string }) => Promise<void>;
};

/** Bound the response body as well as the request; SDK retries stop at headers. */
export async function downloadArchive(client: Pick<S3Client, "send">, bucket: string, key: string, destination: string, options: Options) {
  const deadline = Date.now() + options.timeoutMs;
  const attempts = options.attempts ?? 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (Date.now() >= deadline) throw new ArchiveDownloadError("archive_download_timeout", "Archive download exceeded its time limit. Retry the upload.");
    await options.onEvent?.({ attempt, phase: "start" });
    const controller = new AbortController();
    const abort = () => controller.abort(new ArchiveDownloadError("archive_download_timeout", "Archive download stopped responding. Retry the upload."));
    let idle: ReturnType<typeof setTimeout>;
    const touch = () => { clearTimeout(idle); idle = setTimeout(abort, options.idleTimeoutMs); };
    const total = setTimeout(abort, Math.max(1, deadline - Date.now()));
    let body: Readable | undefined;
    let bytes = 0;
    touch();
    try {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: controller.signal });
      body = object.Body as Readable | undefined;
      if (!body) throw new ArchiveDownloadError("archive_download_incomplete", "Storage returned an empty archive response.");
      if (object.ContentLength !== undefined && object.ContentLength > options.maxBytes) throw new ArchiveDownloadError("artifact_too_large", "Archive exceeds the upload limit.", false);
      const meter = new Transform({ transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length; touch();
        if (bytes > options.maxBytes) done(new ArchiveDownloadError("artifact_too_large", "Archive exceeds the upload limit.", false));
        else done(null, chunk);
      } });
      await pipeline(body, meter, createWriteStream(destination), { signal: controller.signal });
      if (object.ContentLength !== undefined && bytes !== object.ContentLength) throw new ArchiveDownloadError("archive_download_incomplete", "Archive response ended before all bytes arrived.");
      await options.onEvent?.({ attempt, phase: "complete", bytes });
      return;
    } catch (error) {
      // Destroy the body and remove partial bytes before any new attempt.
      body?.destroy();
      await rm(destination, { force: true });
      const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      const failure = controller.signal.aborted ? controller.signal.reason as ArchiveDownloadError
        : error instanceof ArchiveDownloadError ? error
        : new ArchiveDownloadError("archive_download_failed", "Could not read the uploaded archive from storage. Retry the upload.", status !== 403 && status !== 404);
      if (!failure.retryable || attempt === attempts || Date.now() >= deadline) throw failure;
      await options.onEvent?.({ attempt, phase: "retry", bytes, code: failure.code });
    } finally { clearTimeout(idle!); clearTimeout(total); }
  }
}
