import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { basename, extname, join, resolve } from "node:path";

export const apiUrl = (process.env.FLUMEN_API_URL ?? "https://api.flumen.games").replace(/\/$/, "");
const configRoot = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
const credentialFile = join(configRoot, "flumen", "credentials.json");
const pendingFile = join(configRoot, "flumen", "authorization.json");
export const deploymentRequestsFile = join(configRoot, "flumen", "deployment-requests.json");
export const publishRequestsFile = join(configRoot, "flumen", "publish-requests.json");

type Credentials = { token: string; deviceId: string; scopes: string[]; apiUrl: string };
type Pending = { authorizationId: string; claimToken: string; apiUrl: string };
export type GameMetadata = { title?: string; description?: string; category?: string; tags?: string[] };
export type CreatorGame = GameMetadata & { id: string; visibility: string; thumbnailUrl: string | null; draftReleaseId: string | null; liveReleaseId: string | null };

export async function readState<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await readFile(path, "utf8")) as T; } catch { return null; }
}
export async function saveState(path: string, value: unknown) {
  await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(value), { mode: 0o600 });
  await chmod(path, 0o600);
}
export async function requestJson<T>(path: string, init: RequestInit = {}, authToken?: string): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, { ...init, headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}), ...init.headers } });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Flumen API error ${response.status}`);
  return data;
}
export async function getCredentials() {
  const value = await readState<Credentials>(credentialFile);
  if (!value || value.apiUrl !== apiUrl) throw new Error("Flumen is not connected. Call connect_flumen first.");
  return value;
}
export function defaultDeviceName() { return `${basename(homedir())}@${hostname()}`; }

export async function beginConnection(deviceName = defaultDeviceName()) {
  const authorization = await requestJson<{ authorizationId: string; code: string; claimToken: string; expiresAt: string; verificationUrl: string }>("/api/creator/authorizations", { method: "POST", body: JSON.stringify({ deviceName, scopes: ["games:read", "games:write", "games:publish"] }) });
  await saveState(pendingFile, { authorizationId: authorization.authorizationId, claimToken: authorization.claimToken, apiUrl });
  return { status: "pending", code: authorization.code, verificationUrl: authorization.verificationUrl, expiresAt: authorization.expiresAt, message: "Open verificationUrl, sign in to Flumen, and approve this device." };
}
export async function finishConnection() {
  const pending = await readState<Pending>(pendingFile);
  if (!pending || pending.apiUrl !== apiUrl) throw new Error("No pending Flumen connection. Call connect_flumen first.");
  const response = await requestJson<{ status: string; deviceId?: string; scopes?: string[] }>(`/api/creator/authorizations/${encodeURIComponent(pending.authorizationId)}`, {}, pending.claimToken);
  if (response.status === "approved" && response.deviceId) {
    await saveState(credentialFile, { token: pending.claimToken, deviceId: response.deviceId, scopes: response.scopes ?? [], apiUrl });
    await rm(pendingFile, { force: true });
    return { status: "connected", deviceId: response.deviceId, scopes: response.scopes ?? [] };
  }
  if (response.status === "expired") { await rm(pendingFile, { force: true }); throw new Error("Authorization expired. Call connect_flumen again."); }
  return { status: response.status, message: "Waiting for approval in Flumen" };
}
export async function waitForConnection() {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const result = await finishConnection();
    if (result.status === "connected") return result;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
  }
  throw new Error("Authorization timed out. Call connect_flumen again.");
}
export async function connectAndWait(deviceName?: string) {
  const started = await beginConnection(deviceName);
  return { ...(await waitForConnection()), verificationUrl: started.verificationUrl };
}
export async function disconnect() {
  await rm(credentialFile, { force: true });
  await rm(pendingFile, { force: true });
  return { disconnected: true };
}
export async function listGames(query?: string) {
  const rows = await requestJson<CreatorGame[]>("/api/creator/games", {}, (await getCredentials()).token);
  const normalized = query?.trim().toLowerCase();
  return normalized ? rows.filter((game) => game.title?.toLowerCase().includes(normalized) || game.id === query) : rows;
}
export async function createGame(input: GameMetadata & { idempotencyKey?: string }) {
  return requestJson<CreatorGame>("/api/creator/games", { method: "POST", body: JSON.stringify({ ...input, idempotencyKey: input.idempotencyKey ?? randomUUID() }) }, (await getCredentials()).token);
}
export async function updateGame(gameId: string, metadata: GameMetadata & { thumbnailPath?: string }) {
  const auth = await getCredentials();
  const game = await requestJson<CreatorGame>(`/api/creator/games/${encodeURIComponent(gameId)}`, { method: "PATCH", body: JSON.stringify(metadata) }, auth.token);
  if (metadata.thumbnailPath) {
    const bytes = await readFile(resolve(metadata.thumbnailPath));
    const extension = extname(metadata.thumbnailPath).toLowerCase();
    const contentType = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : extension === ".webp" ? "image/webp" : extension === ".png" ? "image/png" : null;
    if (!contentType) throw new Error("Thumbnail must be PNG, JPEG, or WebP");
    const response = await fetch(`${apiUrl}/api/creator/games/${encodeURIComponent(gameId)}/thumbnail`, { method: "PUT", headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": contentType }, body: bytes });
    if (!response.ok) throw new Error(`Thumbnail upload failed: ${await response.text()}`);
  }
  return game;
}
