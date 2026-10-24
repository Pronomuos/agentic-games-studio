import { apiUrl } from "./config.js";
import type { StoredCredentials } from "./auth-config.js";
import { gamesUploadResourceUrl } from "./auth-config.js";
import { fetchAuthorizationServerMetadata, refreshAccessToken } from "./oauth.js";
import { readStoredCredentials, writeStoredCredentials } from "./credentials-store.js";

let overrideToken: string | undefined;

export function setSessionTokenOverride(token: string | undefined) {
  overrideToken = token?.trim() || undefined;
}

export function sessionTokenOverride() {
  return overrideToken ?? process.env.FLUMEN_TOKEN?.trim();
}

function jwtExpiresAt(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export async function getStoredSession(): Promise<StoredCredentials | null> {
  const envToken = sessionTokenOverride();
  if (envToken) {
    return {
      accessToken: envToken,
      scope: [],
      apiUrl,
      resource: gamesUploadResourceUrl(),
      clientId: process.env.FLUMEN_CLI_CLIENT_ID ?? "flumen-cli",
    };
  }
  const stored = await readStoredCredentials();
  if (!stored || stored.apiUrl !== apiUrl) return null;
  return stored;
}

export async function refreshSessionIfNeeded(stored: StoredCredentials): Promise<StoredCredentials> {
  if (sessionTokenOverride()) return stored;
  const expiresAt = stored.expiresAt ?? jwtExpiresAt(stored.accessToken);
  if (expiresAt !== null && expiresAt > Date.now() + 60_000) return stored;
  if (!stored.refreshToken) throw new Error("Flumen login expired. Run flumen-publish login again.");
  const metadata = await fetchAuthorizationServerMetadata(apiUrl);
  const tokens = await refreshAccessToken(metadata, stored.clientId, stored.refreshToken, stored.resource);
  const refreshed: StoredCredentials = {
    ...stored,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? stored.refreshToken,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    scope: tokens.scope ? tokens.scope.split(/\s+/).filter(Boolean) : stored.scope,
    tokenType: tokens.token_type ?? stored.tokenType,
  };
  await writeStoredCredentials(refreshed);
  return refreshed;
}

export async function requireAccessToken(): Promise<string> {
  const session = await getStoredSession();
  if (!session) throw new Error("No saved Flumen login is accessible. In an agent sandbox, retry with permission to access the OS keyring. Otherwise run flumen-publish login.");
  const active = await refreshSessionIfNeeded(session);
  return active.accessToken;
}
