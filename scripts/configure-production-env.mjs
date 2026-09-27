#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const envArgument = process.argv.slice(2).find((argument) => !argument.startsWith("--"));
const envPath = resolve(envArgument ?? ".env");
const useLocalStorage = process.argv.includes("--local");
if (!existsSync(envPath)) {
  console.error(`Missing ${envPath}; copy infra/env.server.example first.`);
  process.exit(1);
}

const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
const values = new Map();
for (const line of lines) {
  if (!line || line.trimStart().startsWith("#")) continue;
  const separator = line.indexOf("=");
  if (separator > 0) values.set(line.slice(0, separator).trim(), line.slice(separator + 1));
}

const defaults = {
  NODE_ENV: "production",
  POSTGRES_PASSWORD: randomBytes(24).toString("hex"),
  TELEGRAM_WEBHOOK_SECRET: randomBytes(24).toString("hex"),
  LLM_GATEWAY_JWT_SECRET: randomBytes(32).toString("hex"),
  CHAT_TOOL_TOKEN: randomBytes(32).toString("hex"),
  AGENT_CALLBACK_TOKEN: randomBytes(32).toString("hex"),
  FORGEJO_WRITE_PASSWORD: randomBytes(24).toString("hex"),
  FORGEJO_READ_PASSWORD: randomBytes(24).toString("hex"),
  TELEGRAM_POLLING: "0",
  API_PUBLIC_URL: "https://games-api.flumen.tech",
  API_INTERNAL_URL: "http://api:3000",
  MINIAPP_PUBLIC_URL: "https://games.flumen.tech",
  MINIAPP_URL: "https://games.flumen.tech",
  MULTIPLAYER_PUBLIC_URL: "wss://games.flumen.tech/ws",
  CORS_ALLOWED_ORIGINS: "https://games.flumen.tech",
  GAMES_API_DOMAIN: "games-api.flumen.tech",
  GAMES_APP_DOMAIN: "games.flumen.tech",
  RELEASE_STORAGE: useLocalStorage ? "local" : "r2",
  REPOSITORY_BACKEND: "dual",
  FORGEJO_INTERNAL_URL: "http://forgejo:3000",
  FORGEJO_OWNER: "flumen-games",
  FORGEJO_WRITE_USER: "flumen-worker",
  FORGEJO_READ_USER: "flumen-chat",
  REPO_CACHE_ROOT: "/data/repositories",
  ...(useLocalStorage
    ? { R2_PUBLIC_BASE_URL: "https://games-api.flumen.tech/static/releases" }
    : {}),
};

const alwaysOverride = new Set([
  "NODE_ENV",
  "TELEGRAM_POLLING",
  "API_PUBLIC_URL",
  "API_INTERNAL_URL",
  "MINIAPP_PUBLIC_URL",
  "MINIAPP_URL",
  "MULTIPLAYER_PUBLIC_URL",
  "CORS_ALLOWED_ORIGINS",
  "GAMES_API_DOMAIN",
  "GAMES_APP_DOMAIN",
  "RELEASE_STORAGE",
]);
if (useLocalStorage) alwaysOverride.add("R2_PUBLIC_BASE_URL");

for (const [key, value] of Object.entries(defaults)) {
  const existing = values.get(key);
  if (
    alwaysOverride.has(key) ||
    !existing ||
    existing.startsWith("CHANGE_ME") ||
    (useLocalStorage && key === "R2_PUBLIC_BASE_URL")
  ) {
    values.set(key, value);
  }
}
values.set(
  "DATABASE_URL",
  `postgresql://flumen:${values.get("POSTGRES_PASSWORD")}@postgres:5432/flumen_games`,
);
values.set("REDIS_URL", "redis://redis:6379");

const seen = new Set();
const output = lines.map((line) => {
  const separator = line.indexOf("=");
  if (separator < 1 || line.trimStart().startsWith("#")) return line;
  const key = line.slice(0, separator).trim();
  if (!values.has(key)) return line;
  seen.add(key);
  return `${key}=${values.get(key)}`;
});
for (const [key, value] of values) {
  if (!seen.has(key)) output.push(`${key}=${value}`);
}

writeFileSync(envPath, `${output.join("\n").replace(/\n+$/, "")}\n`, {
  mode: 0o600,
});
console.log(`Updated ${envPath}; existing secrets were preserved.`);
