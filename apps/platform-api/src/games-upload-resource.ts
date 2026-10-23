import { env } from "./env.js";

export function canonicalGamesUploadResourceUrl() {
  return env.gamesUploadResourceUrl.replace(/\/$/, "");
}

export function gamesUploadResourceIdentifiers() {
  return [canonicalGamesUploadResourceUrl()];
}

export function normalizeGamesUploadResourceIdentifier(value: string) {
  return value.trim().replace(/\/$/, "");
}

export function canonicalMcpResourceUrl() {
  return `${env.apiPublicUrl.replace(/\/$/, "")}/mcp`;
}
export function oauthResourceIdentifiers() {
  return [...gamesUploadResourceIdentifiers(), canonicalMcpResourceUrl()];
}
