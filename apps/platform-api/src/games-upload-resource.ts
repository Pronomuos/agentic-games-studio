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
