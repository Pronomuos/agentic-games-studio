#!/usr/bin/env node
/**
 * Register Telegram webhook (production or dev with `pnpm tunnel` on :3000).
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(root, ".env");

function loadEnv() {
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

loadEnv();

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
if (!token) {
  console.error("Set TELEGRAM_BOT_TOKEN in .env");
  process.exit(1);
}

const base =
  process.env.LLM_GATEWAY_PUBLIC_URL?.trim() ||
  process.env.API_PUBLIC_URL?.trim();
if (!base || base.includes("localhost")) {
  console.error(
    "Set LLM_GATEWAY_PUBLIC_URL to your public tunnel (pnpm tunnel), not localhost.",
  );
  process.exit(1);
}

let secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
if (!secret) {
  secret = randomBytes(24).toString("hex");
  console.log(`Generated TELEGRAM_WEBHOOK_SECRET=${secret}`);
  console.log("Add this line to .env and re-run if you want a fixed secret.");
}

const webhookUrl = `${base.replace(/\/$/, "")}/telegram/webhook`;

async function api(method, body) {
  const res = await fetch(
    `https://api.telegram.org/bot${token}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return res.json();
}

const me = await api("getMe");
if (!me.ok) {
  console.error("getMe failed:", me);
  process.exit(1);
}
console.log(`Bot: @${me.result.username}`);

const set = await api("setWebhook", {
  url: webhookUrl,
  secret_token: secret,
  allowed_updates: ["message", "callback_query", "pre_checkout_query"],
  drop_pending_updates: true,
});
console.log("setWebhook:", set);

const commands = await api("setMyCommands", {
  commands: [
    { command: "start", description: "Открыть Flumen Games" },
    { command: "buy", description: "Пополнить баланс" },
    { command: "balance", description: "Показать баланс" },
    { command: "terms", description: "Условия оплаты" },
    { command: "paysupport", description: "Поддержка по платежам" },
  ],
});
console.log("setMyCommands:", commands);

const info = await api("getWebhookInfo");
console.log("webhook URL:", info.result?.url);
