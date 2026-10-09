#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const envArgument = process.argv.slice(2).find((argument) => !argument.startsWith("--"));
const envPath = resolve(envArgument ?? ".env");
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

const postgresPassword = values.get("POSTGRES_PASSWORD");
if (!postgresPassword || postgresPassword.startsWith("CHANGE_ME")) {
  console.error("Set POSTGRES_PASSWORD in .env before configuring platform production.");
  process.exit(1);
}

function r2Configured() {
  const id = values.get("R2_ACCOUNT_ID")?.trim();
  const key = values.get("R2_ACCESS_KEY_ID")?.trim();
  const secret = values.get("R2_SECRET_ACCESS_KEY")?.trim();
  return Boolean(id && key && secret);
}

const releaseStorage = r2Configured() ? "r2" : "local";

const defaults = {
  ACME_EMAIL: "admin@flumen.tech",
  PLATFORM_WEB_PUBLIC_URL: "https://games.flumen.tech",
  PLATFORM_API_PUBLIC_URL: "https://games.flumen.tech",
  PLATFORM_PLAY_BASE_URL: "https://share-games.flumen.tech",
  FLUMEN_GAMES_UPLOAD_RESOURCE_URL: "https://games.flumen.tech/api/games-upload",
  FLUMEN_CLI_CLIENT_ID: "flumen-cli",
  FLUMEN_API_URL: "https://games.flumen.tech",
  PLATFORM_RELEASE_STORAGE: releaseStorage,
  PLATFORM_UPLOAD_BUCKET: "flumen-platform-uploads",
  PLATFORM_RELEASE_BUCKET: "flumen-platform-releases",
  E2B_CREATOR_BUILD_TEMPLATE_ID: "flumen-creator-build",
  E2B_SANDBOX_TIMEOUT_MS: "1800000",
  PLATFORM_AUTH_SECRET: randomBytes(32).toString("hex"),
  PLATFORM_VISITOR_SECRET: randomBytes(32).toString("hex"),
};

const alwaysOverride = new Set([
  "PLATFORM_WEB_PUBLIC_URL",
  "PLATFORM_API_PUBLIC_URL",
  "PLATFORM_PLAY_BASE_URL",
  "FLUMEN_GAMES_UPLOAD_RESOURCE_URL",
  "FLUMEN_CLI_CLIENT_ID",
  "FLUMEN_API_URL",
  "PLATFORM_RELEASE_STORAGE",
  "PLATFORM_DATABASE_URL",
]);

for (const [key, value] of Object.entries(defaults)) {
  const existing = values.get(key);
  if (
    alwaysOverride.has(key) ||
    !existing ||
    existing.startsWith("CHANGE_ME") ||
    existing.startsWith("REPLACE_WITH") ||
    existing.startsWith("development-only")
  ) {
    values.set(key, value);
  }
}

values.set(
  "PLATFORM_DATABASE_URL",
  `postgresql://flumen:${postgresPassword}@postgres:5432/flumen_platform`,
);
if (!values.get("REDIS_URL")) values.set("REDIS_URL", "redis://redis:6379");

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

writeFileSync(envPath, `${output.join("\n").replace(/\n+$/, "")}\n`, { mode: 0o600 });

const missingAuth = [];
if (!values.get("GOOGLE_CLIENT_ID") || !values.get("GOOGLE_CLIENT_SECRET")) {
  missingAuth.push("GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET (optional social login)");
}
if (!values.get("SMTP_HOST") || !values.get("SMTP_PASSWORD")) {
  missingAuth.push("SMTP_* (email sign-in / verification)");
}
console.log(`Updated ${envPath} with platform production keys (secrets preserved where set).`);
if (releaseStorage === "local") {
  console.warn("Warning: R2 credentials missing — PLATFORM_RELEASE_STORAGE=local (uploads on VM volume).");
}
if (missingAuth.length) {
  console.warn("Warning: OAuth sign-in may not work until you set:", missingAuth.join("; "));
}
