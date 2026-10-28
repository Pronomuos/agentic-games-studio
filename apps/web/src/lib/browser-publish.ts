import { api } from "./api";

export type Publication = { gameId: string; status: "idle" | "uploading" | "processing" | "ready" | "failed"; publicUrl: string | null; requestKey: string; generation?: number; errorMessage?: string | null; upload?: { url: string; direct: boolean; contentType: string; method: "PUT" } };
export type PublishMetadata = { title: string; description: string; category: string; visibility: "public" | "unlisted"; thumbnailBase64?: string; thumbnailContentType?: string };

export function worldLink(value: string) {
  if (value.length > 4096) return null;
  try { const url = new URL(value.trim()); return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.href : null; } catch { return null; }
}

export async function publishLinkedWorld(input: { url: string; requestKey: string; gameId?: string; metadata: PublishMetadata; signal: AbortSignal }) {
  const url = worldLink(input.url);
  if (!url) throw new Error("Enter a valid HTTPS link to your creation.");
  return api<Publication>("/api/studio/publish/link", { method: "POST", signal: input.signal, body: JSON.stringify({ ...input.metadata, url, requestKey: input.requestKey, ...(input.gameId ? { gameId: input.gameId } : {}) }) });
}

export async function publishBrowserWorld(input: { archive: File; sha256: string; requestKey: string; gameId?: string; metadata: PublishMetadata; signal: AbortSignal; progress: (stage: string) => void; started: (id: string) => void }) {
  input.signal.throwIfAborted();
  input.progress("Preparing your creation…");
  let result = await api<Publication>("/api/studio/publish", { method: "POST", signal: input.signal, body: JSON.stringify({ ...input.metadata, ...(input.gameId ? { gameId: input.gameId } : {}), engine: "html5", kind: "static", sha256: input.sha256, requestKey: input.requestKey }) });
  input.started(result.gameId);
  input.signal.throwIfAborted();
  if (result.status === "uploading") {
    if (!result.upload) throw new Error("Couldn't start the upload. Your details are safe — try again.");
    input.progress("Uploading your creation…");
    const destination = new URL(result.upload.url, window.location.origin);
    if (result.upload.direct) {
      const response = await fetch(destination, { method: "PUT", body: input.archive, headers: { "Content-Type": "application/zip" }, credentials: "omit", signal: input.signal });
      if (!response.ok) throw new Error("Couldn't upload your creation. Check your connection and try again.");
    } else {
      if (destination.origin !== window.location.origin || !destination.pathname.startsWith("/api/studio/games/")) throw new Error("The upload address isn't available. Please try again.");
      result = await api<Publication>(destination.pathname, { method: "PUT", body: input.archive, headers: { "Content-Type": "application/zip", "X-Publish-Generation": String(result.generation) }, signal: input.signal });
    }
  }
  const startedAt = Date.now();
  while (!["ready", "failed"].includes(result.status)) {
    input.signal.throwIfAborted();
    input.progress("Checking your creation… You can find its progress in Workspace.");
    if (Date.now() - startedAt > 360_000) throw new Error("Your creation is still processing. Open Workspace to check its progress.");
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => { clearTimeout(timer); reject(input.signal.reason); };
      const timer = window.setTimeout(() => { input.signal.removeEventListener("abort", onAbort); resolve(); }, 1500);
      input.signal.addEventListener("abort", onAbort, { once: true });
    });
    result = await api<Publication>(`/api/studio/games/${encodeURIComponent(result.gameId)}/publish`, { signal: input.signal });
    if (result.requestKey !== input.requestKey) throw new Error("Another update has started for this creation. Open Workspace to see its progress.");
  }
  if (result.status === "failed") throw new Error(result.errorMessage || "Your creation couldn't be published. Check the build and try again.");
  if (!result.publicUrl) throw new Error("Your creation is ready, but its link isn't available yet. Open Workspace to find it.");
  return result;
}
