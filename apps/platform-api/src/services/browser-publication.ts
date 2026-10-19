/** Validate the browser transport before creating a draft or storing a cover. */
export function validBrowserPublication(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const value = body as Record<string, unknown>;
  if (value.gameId !== undefined && (typeof value.gameId !== "string" || !value.gameId || value.gameId.length > 128)) return false;
  if ((!value.gameId && (typeof value.title !== "string" || !value.title.trim())) || (value.title !== undefined && (typeof value.title !== "string" || value.title.length > 100))) return false;
  if (value.description !== undefined && (typeof value.description !== "string" || value.description.length > 10_000)) return false;
  if (value.category !== undefined && (typeof value.category !== "string" || value.category.length > 40)) return false;
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.length > 20 || value.tags.some((tag) => typeof tag !== "string"))) return false;
  if (typeof value.requestKey !== "string" || !/^[a-zA-Z0-9_-]{8,128}$/.test(value.requestKey)) return false;
  if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) return false;
  if (!["public", "unlisted"].includes(String(value.visibility)) || value.kind !== "static" || !["html5", "threejs", "unity_web", "godot_web"].includes(String(value.engine))) return false;
  if (value.thumbnailBase64 !== undefined && (typeof value.thumbnailBase64 !== "string" || value.thumbnailBase64.length > 14_000_000)) return false;
  if (value.thumbnailContentType !== undefined && !["image/png", "image/jpeg", "image/webp"].includes(String(value.thumbnailContentType))) return false;
  return true;
}

export function linkedWorldUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  try { const url = new URL(value.trim()); return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.href : null; } catch { return null; }
}

export function validLinkedPublication(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  return Boolean(linkedWorldUrl((body as Record<string, unknown>).url)) && validBrowserPublication({ ...body, kind: "static", engine: "html5", sha256: "0".repeat(64) });
}
