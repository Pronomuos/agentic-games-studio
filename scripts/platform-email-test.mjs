#!/usr/bin/env node
import nodemailer from "nodemailer";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(name) {
  const path = join(root, name);
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq);
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile(".env");
loadEnvFile(".env.platform.local");

const host = process.env.SMTP_HOST ?? "smtp.yandex.com.tr";
const port = Number(process.env.SMTP_PORT ?? "465");
const user = process.env.SMTP_USER ?? process.env.EMAIL_INFO;
const pass = process.env.SMTP_PASSWORD ?? process.env.EMAIL_INFO_PASSWORD;
const to = process.argv[2] ?? user;

if (!user || !pass) {
  console.error("Set SMTP_USER/SMTP_PASSWORD or EMAIL_INFO/EMAIL_INFO_PASSWORD in .env.platform.local");
  process.exit(1);
}

const transporter = nodemailer.createTransport({
  host,
  port,
  secure: port === 465,
  auth: { user, pass },
  connectionTimeout: 20_000,
  tls: port === 465 ? { servername: host } : undefined,
});

await transporter.verify();
console.log("SMTP verify OK", host, port);
const info = await transporter.sendMail({
  from: user,
  to,
  subject: "Flumen platform SMTP test",
  text: "If you see this, registration emails will work.",
});
console.log("Sent", info.messageId, "→", to);
