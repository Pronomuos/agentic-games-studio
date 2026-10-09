import { homedir } from "node:os";
import { join } from "node:path";
import { apiUrl } from "./config.js";

export type StoredCredentials = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  tokenType?: string;
  scope: string[];
  apiUrl: string;
  resource: string;
  clientId: string;
};

export type CredStorage = "auto" | "file" | "keyring";

export function configDir() {
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
}

export function authConfigPath() {
  return join(configDir(), "flumen", "auth.json");
}

export function resolveCredStorage(): CredStorage {
  const raw = process.env.FLUMEN_TOKEN_STORAGE?.trim().toLowerCase();
  if (raw === "file" || raw === "keyring" || raw === "auto") return raw;
  return "auto";
}

export function gamesUploadResourceUrl() {
  const fromEnv = process.env.FLUMEN_GAMES_UPLOAD_RESOURCE_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  return `${apiUrl}/api/games-upload`;
}

export function oauthIssuer() {
  return `${apiUrl}/api/auth`;
}

export function resolveCliClientId() {
  return process.env.FLUMEN_CLI_CLIENT_ID?.trim() || process.env.FLUMEN_CLI_PUBLIC_CLIENT_ID?.trim() || "flumen-cli";
}
