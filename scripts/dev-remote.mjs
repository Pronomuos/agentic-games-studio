#!/usr/bin/env node
/**
 * Watch local repo and rsync to games dev VM (pnpm dev runs there).
 *
 *   GAMES_DEV_HOST=yauser@<external-ip> pnpm dev:remote
 */
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const host = process.env.GAMES_DEV_HOST?.trim();

if (!host) {
  console.error(
    "Set GAMES_DEV_HOST=yauser@<games-vm-ip> (terraform output games_external_ip)",
  );
  process.exit(1);
}

const remote = `${host}:~/flumen-games/`;
const excludes = [
  "node_modules",
  ".git",
  "data",
  "dist",
  ".turbo",
  "infra/bin",
  ".env",
  "apps/miniapp/.env.development",
];

function rsync() {
  const args = [
    "-avz",
    "--delete",
    ...excludes.flatMap((e) => ["--exclude", e]),
    `${root}/`,
    remote,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("rsync", args, { stdio: "inherit" });
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`rsync exit ${code}`)),
    );
  });
}

let timer;
function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`\n[dev:remote] sync → ${remote}`);
    rsync().catch((e) => console.error(e.message));
  }, 400);
}

console.log(`[dev:remote] initial sync → ${remote}`);
await rsync().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

console.log("[dev:remote] watching for changes (Ctrl+C to stop)…");
watch(root, { recursive: true }, (_event, filename) => {
  if (!filename) return;
  if (excludes.some((ex) => filename.includes(ex))) return;
  scheduleSync();
});
