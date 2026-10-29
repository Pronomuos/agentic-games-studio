import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { basename, extname, resolve } from "node:path";
import { apiUrl } from "./config.js";
export { apiUrl } from "./config.js";
import { gamesUploadResourceUrl } from "./auth-config.js";
import { requireAccessToken } from "./session.js";
import { logout as disconnect } from "./login.js";

export type GameMetadata = { title?: string; description?: string; category?: string; tags?: string[] };
export type CreatorGame = GameMetadata & {
  id: string;
  visibility: string;
  thumbnailUrl: string | null;
  artifactUrl: string | null;
  publish: { status: string; errorCode: string | null; errorMessage: string | null; buildLog: string | null };
};

const API_ERROR_MESSAGES: Record<string, string> = {
  confirmation_required: "Permanent deletion requires explicit approval. Use games delete <id> --yes only after confirming the exact game.",
  use_versioned_draft_endpoint: "Upgrade to @flumen-publish/games@3 and edit the draft with games update <id>.",
  upload_draft_first: "Upload a new draft with games upload --game <id> before editing.",
  draft_conflict: "The draft changed. Read it again with games draft <id>, then retry with the current --version.",
  invalid_video: "Video must be MP4 (H.264) or WebM, up to 60 seconds and 100 MB.",
  draft_already_published: "Upload a new draft before editing this game.",
  unauthorized: "Your Flumen login is missing or expired. Run `flumen-publish login`, then try again.",
  missing_scope: "Your login does not allow publishing games. Run `flumen-publish logout`, then `flumen-publish login` to grant the required permissions.",
  not_found: "The requested game no longer exists, or belongs to another account. Run `flumen-publish games list` and retry with a valid ID.",
  game_not_found: "This game no longer exists or was archived. Publish again without `--game` to create or reuse a game via idempotency, or pass an ID from `flumen-publish games list` with `--game`.",
  invalid_input: "Flumen rejected the request because a required value is missing or invalid. Check the command arguments and try again.",
  publish_superseded: "A newer publication for this game has started. Wait for it or run the publish command again with the files you want to keep.",
  artifact_too_large: "The uploaded archive is larger than the server limit. Remove unused files and try again.",
  upload_missing_or_too_large: "The upload is missing or exceeds the server limit. Check the path and archive size, then try again.",
  game_not_ready: "The game has no successful build yet. Fix the build error and run the publish command again.",
};

export class FlumenApiError extends Error {
  constructor(public readonly code: string, public readonly status: number, detail?: string) {
    const help = API_ERROR_MESSAGES[code];
    super(help ? `${help} (${code})` : `${detail || `Flumen API request failed with HTTP ${status}`} (${code})`);
    this.name = "FlumenApiError";
  }
}

export async function readState<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await readFile(path, "utf8")) as T; } catch { return null; }
}
export async function saveState(path: string, value: unknown) {
  await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(value), { mode: 0o600 });
  await chmod(path, 0o600);
}
export async function requestJson<T>(path: string, init: RequestInit = {}, authToken?: string | null): Promise<T> {
  let token = authToken;
  if (token === undefined) {
    const { resolveAuthToken } = await import("./auth-context.js");
    token = await resolveAuthToken();
  }
  const resource = gamesUploadResourceUrl();
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(30_000),
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}`, Resource: resource } : {}),
      ...init.headers,
    },
  });
  const body = await response.text();
  let data: T & { error?: string | { code?: string; message?: string }; message?: string; error_description?: string };
  try {
    data = (body ? JSON.parse(body) : {}) as typeof data;
  } catch {
    if (!response.ok) throw new FlumenApiError("invalid_response", response.status, body.slice(0, 300));
    throw new Error("Flumen returned an invalid JSON response. Please retry; if the problem continues, check the service status.");
  }
  if (!response.ok) {
    const code = typeof data.error === "string" ? data.error : data.error?.code ?? `http_${response.status}`;
    const detail = typeof data.error === "object" ? data.error.message : data.message ?? data.error_description;
    throw new FlumenApiError(code, response.status, detail);
  }
  return data;
}

export async function getCredentials() {
  const token = await requireAccessToken();
  const { getStoredSession } = await import("./session.js");
  const session = await getStoredSession();
  if (!session) throw new Error("Flumen is not connected. Run flumen-publish login.");
  return {
    token,
    deviceId: session.clientId,
    scopes: session.scope,
    apiUrl: session.apiUrl,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
  };
}

export function defaultDeviceName() { return `${basename(homedir())}@${hostname()}`; }

export { disconnect };

async function creatorAccessToken() {
  const { resolveAuthToken } = await import("./auth-context.js");
  return resolveAuthToken();
}

export async function listGames(query?: string) {
  const rows = await requestJson<CreatorGame[]>("/api/games-upload/games", {}, await creatorAccessToken());
  const normalized = query?.trim().toLowerCase();
  return normalized ? rows.filter((game) => game.title?.toLowerCase().includes(normalized) || game.id === query) : rows;
}
export async function deleteGame(gameId: string, options: { confirm: true }): Promise<{ gameId: string; deleted: true }> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(gameId ?? "")) throw new Error("Provide one exact game ID from games list.");
  if (options?.confirm !== true) throw new Error("Permanent deletion requires explicit approval of this exact game; pass confirm: true.");
  return requestJson(`/api/games-upload/games/${encodeURIComponent(gameId)}`, {
    method: "DELETE", body: JSON.stringify({ confirm: true }),
  }, await creatorAccessToken());
}
export type DraftDetails = {
  gameId: string; version: number; title: string; description: string; visibility: "public" | "unlisted";
  editorUrl: string; published: boolean; video: { name: string; duration: number; url: string } | null;
};
export async function getGameDraft(gameId: string) {
  return requestJson<DraftDetails>(`/api/games-upload/games/${encodeURIComponent(gameId)}/draft`, {}, await creatorAccessToken());
}
export async function checkGamePreview(gameId: string, paths?: string[]) {
  return requestJson<{ gameId: string; passed: boolean; checkedAt: string; checks: { path: string; status: number | null; ok: boolean; errorCode?: string }[]; browserGameplay: "not_run"; coverage: string }>(
    `/api/games-upload/games/${encodeURIComponent(gameId)}/preview/check`, { method: "POST", body: JSON.stringify(paths ? { paths } : {}) }, await creatorAccessToken());
}
export async function updateGame(gameId: string, metadata: GameMetadata & { version?: number; visibility?: "public" | "unlisted"; thumbnailPath?: string; thumbnailBase64?: string; videoPath?: string }) {
  if (metadata.title !== undefined && (typeof metadata.title !== "string" || !metadata.title.trim() || metadata.title.trim().length > 100)) throw new Error("Title must contain 1–100 characters.");
  if (metadata.description !== undefined && (typeof metadata.description !== "string" || metadata.description.length > 5000)) throw new Error("Description is optional and must be at most 5,000 characters.");
  if (metadata.visibility !== undefined && !["public", "unlisted"].includes(metadata.visibility)) throw new Error("Visibility must be public or unlisted.");
  const token = await creatorAccessToken();
  const base = `/api/games-upload/games/${encodeURIComponent(gameId)}/draft`;
  const current = await getGameDraft(gameId);
  let draft = await requestJson<DraftDetails>(base, { method: "PATCH", body: JSON.stringify({ version: metadata.version ?? current.version, title: metadata.title?.trim(), description: metadata.description, visibility: metadata.visibility }) }, token);
  async function media(kind: "video" | "cover", bytes: Buffer, contentType: string, name: string) {
    const response = await fetch(`${apiUrl}${base}/${kind}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, Resource: gamesUploadResourceUrl(), "Content-Type": contentType, "X-Draft-Version": String(draft.version), "X-File-Name": encodeURIComponent(name) }, body: bytes });
    if (!response.ok) { const data = await response.json() as { error?: string }; throw new FlumenApiError(data.error ?? "upload_failed", response.status); }
    draft = await response.json() as DraftDetails;
  }
  if (metadata.videoPath) {
    const extension = extname(metadata.videoPath).toLowerCase();
    if (![".mp4", ".webm"].includes(extension)) throw new Error("Video must be MP4 (H.264) or WebM, up to 60 seconds and 100 MB.");
    const bytes = await readFile(resolve(metadata.videoPath));
    if (bytes.length > 100 * 1024 * 1024) throw new Error("Video exceeds 100 MB.");
    await media("video", bytes, extension === ".mp4" ? "video/mp4" : "video/webm", basename(metadata.videoPath));
  }
  if (metadata.thumbnailPath) {
    const extension = extname(metadata.thumbnailPath).toLowerCase();
    const contentType = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : extension === ".webp" ? "image/webp" : extension === ".png" ? "image/png" : null;
    if (!contentType) throw new Error("Cover must be PNG, JPEG, or WebP.");
    await media("cover", await readFile(resolve(metadata.thumbnailPath)), contentType, basename(metadata.thumbnailPath));
  } else if (metadata.thumbnailBase64) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(metadata.thumbnailBase64);
    if (!match) throw new Error("Cover must be a PNG, JPEG, or WebP data URL.");
    await media("cover", Buffer.from(match[2]!, "base64"), match[1]!, "cover");
  }
  return draft;
}


/** Publish only the revision the author has approved; never fetch a newer version implicitly. */
export async function publishGameDraft(gameId: string, version: number): Promise<{ gameId: string; publicUrl: string }> {
  if (!gameId || !Number.isSafeInteger(version) || version < 1) throw new Error("Provide the reviewed draft version with --version <positive integer>. Publish only after the author's explicit approval.");
  return requestJson(`/api/games-upload/games/${encodeURIComponent(gameId)}/draft/publish`, {
    method: "POST", body: JSON.stringify({ version }),
  }, await creatorAccessToken());
}

export async function gameLogs(gameId: string, type: "build" | "runtime" = "build", lines = 200) {
  if (!["build", "runtime"].includes(type) || !Number.isSafeInteger(lines) || lines < 1 || lines > 1000) throw new Error("Log type must be build or runtime, lines must be 1–1000.");
  return requestJson<{ gameId: string; type: string; text: string; truncated: boolean }>(`/api/games-upload/games/${encodeURIComponent(gameId)}/logs?type=${type}&lines=${lines}`, {}, await creatorAccessToken());
}
