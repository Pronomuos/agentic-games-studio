#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(process.argv[2] ?? ".env");
if (!existsSync(envPath)) {
  console.error(`Missing environment file: ${envPath}`);
  process.exit(1);
}

const values = {};
for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
  const line = rawLine.trim();
  if (!line || line.startsWith("#")) continue;
  const separator = line.indexOf("=");
  if (separator < 1) continue;
  const key = line.slice(0, separator).trim();
  let value = line.slice(separator + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  values[key] = value;
}

const required = [
  "POSTGRES_PASSWORD",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_BOT_USERNAME",
  "TELEGRAM_WEBHOOK_SECRET",
  "API_PUBLIC_URL",
  "MINIAPP_PUBLIC_URL",
  "MULTIPLAYER_PUBLIC_URL",
  "GAMES_API_DOMAIN",
  "GAMES_APP_DOMAIN",
  "E2B_API_KEY",
  "CHAT_TOOL_TOKEN",
  "AGENT_CALLBACK_TOKEN",
  "LLM_GATEWAY_JWT_SECRET",
  "RELEASE_STORAGE",
  "R2_PUBLIC_BASE_URL",
];
if (values.CREATOR_DEPLOYMENTS_ENABLED === "true") {
  required.push("CREATOR_PLAY_BASE_URL");
}
if (values.CREATOR_DEPLOYMENTS_ENABLED === "true" && values.RELEASE_STORAGE === "r2") {
  required.push(
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET",
    "CREATOR_R2_BUCKET",
    "CREATOR_UPLOAD_BUCKET",
  );
}
if (["dual", "forgejo"].includes(values.REPOSITORY_BACKEND)) {
  required.push(
    "FORGEJO_INTERNAL_URL",
    "FORGEJO_OWNER",
    "FORGEJO_WRITE_USER",
    "FORGEJO_WRITE_TOKEN",
    "FORGEJO_READ_USER",
    "FORGEJO_READ_TOKEN",
  );
}

const invalid = required.filter((key) => {
  const value = values[key];
  return (
    !value ||
    value === "CHANGE_ME" ||
    value.startsWith("CHANGE_ME_") ||
    value.startsWith("dev-") ||
    value.includes("example.com")
  );
});
if (invalid.length > 0) {
  console.error(`Missing or placeholder production values: ${invalid.join(", ")}`);
  process.exit(1);
}

const builderLlmKey = values.LLM_PROVIDER_API_KEY?.trim();
if (!builderLlmKey || builderLlmKey === "CHANGE_ME") {
  console.error(
    "Missing or placeholder production values: LLM_PROVIDER_API_KEY",
  );
  process.exit(1);
}
const openRouterKey = values.OPENROUTER_API_KEY?.trim();
if (!openRouterKey || openRouterKey === "CHANGE_ME") {
  console.error("Missing or placeholder production values: OPENROUTER_API_KEY");
  process.exit(1);
}
if (!values.LLM_PROVIDER_BASE_URL?.includes("fireworks.ai")) {
  console.error("LLM_PROVIDER_BASE_URL must point to Fireworks");
  process.exit(1);
}
if (
  values.VISUAL_AGENT_ENABLED === "true" ||
  values.VISUAL_AGENT_ENABLED === "1"
) {
  if (!values.VISUAL_AGENT_MODEL?.trim()) {
    console.error(
      "VISUAL_AGENT_MODEL is required when the visual agent is enabled",
    );
    process.exit(1);
  }
  if (
    !["low", "medium", "high"].includes(
      values.VISUAL_AGENT_REASONING_EFFORT,
    )
  ) {
    console.error(
      "VISUAL_AGENT_REASONING_EFFORT must be low, medium or high",
    );
    process.exit(1);
  }
}

if (values.NODE_ENV !== "production") {
  console.error("NODE_ENV must be production");
  process.exit(1);
}
if (!["r2", "local"].includes(values.RELEASE_STORAGE)) {
  console.error("RELEASE_STORAGE must be r2 or local");
  process.exit(1);
}
if (!["archive", "dual", "forgejo"].includes(values.REPOSITORY_BACKEND ?? "archive")) {
  console.error("REPOSITORY_BACKEND must be archive, dual or forgejo");
  process.exit(1);
}
for (const key of ["API_PUBLIC_URL", "MINIAPP_PUBLIC_URL"]) {
  if (!values[key].startsWith("https://")) {
    console.error(`${key} must use https://`);
    process.exit(1);
  }
}
if (!values.MULTIPLAYER_PUBLIC_URL.startsWith("wss://")) {
  console.error("MULTIPLAYER_PUBLIC_URL must use wss://");
  process.exit(1);
}
if (values.CREATOR_DEPLOYMENTS_ENABLED === "true") try {
  const creator = new URL(values.CREATOR_PLAY_BASE_URL);
  if (creator.protocol !== "https:" || [values.API_PUBLIC_URL, values.MINIAPP_PUBLIC_URL, values.R2_PUBLIC_BASE_URL]
    .map((value) => new URL(value).origin).includes(creator.origin)) {
    throw new Error("not an isolated HTTPS origin");
  }
} catch {
  console.error("CREATOR_PLAY_BASE_URL must use an isolated HTTPS origin");
  process.exit(1);
}
if (values.CREATOR_DEPLOYMENTS_ENABLED === "true" && values.RELEASE_STORAGE === "r2" && new Set([
  values.R2_BUCKET, values.CREATOR_R2_BUCKET, values.CREATOR_UPLOAD_BUCKET,
]).size !== 3) {
  console.error("R2_BUCKET, CREATOR_R2_BUCKET and CREATOR_UPLOAD_BUCKET must be separate");
  process.exit(1);
}

console.log("Production environment preflight passed.");
