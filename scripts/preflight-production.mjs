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
if (values.RELEASE_STORAGE === "r2") {
  required.push(
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET",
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
if (values.PAYMENTS_ENABLED === "1") {
  required.push(
    "PAYMENTS_ADMIN_SECRET",
    "PAYMENTS_TERMS_URL",
    "PAYMENTS_TERMS_VERSION",
    "PAYMENTS_SUPPORT_URL",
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

const llmKey =
  values.LLM_PROVIDER_API_KEY?.trim() || values.OPENROUTER_API_KEY?.trim();
if (!llmKey || llmKey === "CHANGE_ME") {
  console.error(
    "Missing or placeholder production values: LLM_PROVIDER_API_KEY or OPENROUTER_API_KEY",
  );
  process.exit(1);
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
if (values.PAYMENTS_ENABLED === "1") {
  for (const key of ["PAYMENTS_TERMS_URL", "PAYMENTS_SUPPORT_URL"]) {
    if (!values[key].startsWith("https://")) {
      console.error(`${key} must use https://`);
      process.exit(1);
    }
  }
  if (values.PAYMENTS_ADMIN_SECRET.length < 24) {
    console.error("PAYMENTS_ADMIN_SECRET must contain at least 24 characters");
    process.exit(1);
  }
  if (!/^[A-Za-z0-9_.-]{1,20}$/.test(values.PAYMENTS_TERMS_VERSION)) {
    console.error("PAYMENTS_TERMS_VERSION must be safe and at most 20 characters");
    process.exit(1);
  }
  const paymentTtl = Number(values.PAYMENT_ORDER_TTL_MINUTES ?? "30");
  const reconcileInterval = Number(
    values.PAYMENT_RECONCILE_INTERVAL_SECONDS ?? "600",
  );
  if (!Number.isFinite(paymentTtl) || paymentTtl < 5 || paymentTtl > 1440) {
    console.error("PAYMENT_ORDER_TTL_MINUTES must be between 5 and 1440");
    process.exit(1);
  }
  if (
    !Number.isFinite(reconcileInterval) ||
    reconcileInterval < 30 ||
    reconcileInterval > 86400
  ) {
    console.error("PAYMENT_RECONCILE_INTERVAL_SECONDS must be between 30 and 86400");
    process.exit(1);
  }
}
if (!values.MULTIPLAYER_PUBLIC_URL.startsWith("wss://")) {
  console.error("MULTIPLAYER_PUBLIC_URL must use wss://");
  process.exit(1);
}

console.log("Production environment preflight passed.");
