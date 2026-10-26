import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

/** Retry the same PUT, reopening the file each time; never log signed URLs. */
export async function uploadArchiveFile(url: URL, archive: string, headers: Record<string, string>, options: { attempts?: number; timeoutMs?: number; idleMs?: number } = {}) {
  const deadline = Date.now() + (options.timeoutMs ?? 600_000);
  const attempts = options.attempts ?? 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const total = setTimeout(abort, Math.max(1, deadline - Date.now()));
    let idle: ReturnType<typeof setTimeout>;
    const touch = () => { clearTimeout(idle); idle = setTimeout(abort, options.idleMs ?? 30_000); };
    const source = createReadStream(archive);
    // Meter through consumption: a data listener would prematurely drain the file.
    const body = Readable.from((async function* () {
      for await (const chunk of source) { touch(); yield chunk; }
    })());
    touch();
    let status: number | undefined;
    try {
      const response = await fetch(url, { method: "PUT", headers, body, duplex: "half", redirect: "error", signal: controller.signal } as RequestInit);
      if (response.ok) return response;
      status = response.status;
      await response.body?.cancel();
      if (status !== 429 && status < 500) throw new Error("non_retryable_upload");
    } catch (error) {
      if ((error instanceof Error && error.message === "non_retryable_upload") || attempt === attempts || Date.now() >= deadline) {
        throw new Error(`Archive transfer failed${status ? ` (HTTP ${status})` : " or stopped responding"}. Retry the same upload command to refresh the upload URL and resume the same draft; do not create another game.`);
      }
    } finally { clearTimeout(total); clearTimeout(idle!); body.destroy(); source.destroy(); }
    // A transient HTTP response reaches here without throwing.
    if (attempt === attempts || Date.now() >= deadline) throw new Error("Archive transfer failed after bounded retries. Retry the same upload command.");
    await new Promise(resolve => setTimeout(resolve, Math.min(250 * 2 ** (attempt - 1), Math.max(0, deadline - Date.now()))));
  }
  throw new Error("Archive transfer failed.");
}
