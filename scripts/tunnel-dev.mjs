#!/usr/bin/env node
/**
 * Quick Cloudflare tunnel for local E2B → LLM gateway (no Homebrew).
 * Downloads cloudflared binary to infra/bin/ on first run.
 */
import { spawn } from "node:child_process";
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import https from "node:https";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const binDir = join(root, "infra", "bin");
const binPath = join(binDir, "cloudflared");
const port = process.env.TUNNEL_PORT ?? "3000";
const envKey = process.env.TUNNEL_ENV_KEY ?? "LLM_GATEWAY_PUBLIC_URL";
const envFile = join(root, ".env");

const CLOUDFLARED_VERSION = "2024.12.2";
const ARCH = process.arch === "arm64" ? "arm64" : "amd64";
const DOWNLOAD_URL = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-darwin-${ARCH}.tgz`;

async function downloadBinary() {
  mkdirSync(binDir, { recursive: true });
  const tgzPath = join(binDir, "cloudflared.tgz");
  console.log(`Downloading cloudflared (${ARCH})…`);

  await new Promise((resolve, reject) => {
    https
      .get(DOWNLOAD_URL, (res) => {
        if (res.statusCode === 302 || res.statusCode === 301) {
          https.get(res.headers.location, (r2) => {
            r2.pipe(createWriteStream(tgzPath)).on("finish", resolve).on("error", reject);
          }).on("error", reject);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`Download failed: HTTP ${res.statusCode}`));
          return;
        }
        res.pipe(createWriteStream(tgzPath)).on("finish", resolve).on("error", reject);
      })
      .on("error", reject);
  });

  const { execSync } = await import("node:child_process");
  execSync(`tar xzf "${tgzPath}" -C "${binDir}"`, { stdio: "inherit" });
  chmodSync(binPath, 0o755);
  console.log(`Installed ${binPath}`);
}

function setEnvLine(content, key, value) {
  const line = `${key}=${value}`;
  const keyRe = new RegExp(`^${key}=.*$`, "m");
  if (keyRe.test(content)) {
    return content.replace(keyRe, line);
  }
  return `${content.trimEnd()}\n${line}\n`;
}

function patchEnv(publicUrl) {
  let content = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  content = setEnvLine(content, envKey, publicUrl);

  if (envKey === "LLM_GATEWAY_PUBLIC_URL" || port === "3000") {
    content = setEnvLine(content, "API_PUBLIC_URL", publicUrl);
    content = setEnvLine(
      content,
      "R2_PUBLIC_BASE_URL",
      `${publicUrl.replace(/\/$/, "")}/static/releases`,
    );
    const miniappEnv = join(root, "apps/miniapp/.env.development");
    if (existsSync(miniappEnv)) {
      let mini = readFileSync(miniappEnv, "utf8");
      mini = setEnvLine(mini, "VITE_API_URL", publicUrl);
      writeFileSync(miniappEnv, mini);
      console.log(`Updated miniapp VITE_API_URL → ${publicUrl}`);
    }
  }

  if (envKey === "MINIAPP_PUBLIC_URL") {
    content = setEnvLine(content, "MINIAPP_URL", publicUrl);
  }

  writeFileSync(envFile, content);
  console.log(`Updated .env → ${envKey}=${publicUrl}`);
  bumpWorkerRevision();
}

/** tsx watch reloads worker → fresh --env-file after tunnel URL change. */
function bumpWorkerRevision() {
  const revisionPath = join(root, "apps/worker/src/tunnel-env-revision.ts");
  writeFileSync(
    revisionPath,
    `/** Bumped by pnpm tunnel when the public URL changes. */\nexport const TUNNEL_ENV_REVISION = ${Date.now()};\n`,
  );
  console.log("Worker reload triggered (tsx watch → new .env).");
}

function extractTunnelUrl(text) {
  const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  return m?.[0] ?? null;
}

async function main() {
  if (!existsSync(binPath)) {
    await downloadBinary();
  }

  console.log(`Starting tunnel → http://localhost:${port}`);
  console.log("(Leave this terminal open while using E2B + OpenCode.)\n");

  const child = spawn(
    binPath,
    ["tunnel", "--url", `http://localhost:${port}`],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  let envPatched = false;
  const onData = (chunk) => {
    const text = chunk.toString();
    process.stderr.write(text);
    if (!envPatched) {
      const url = extractTunnelUrl(text);
      if (url) {
        envPatched = true;
        patchEnv(url);
      }
    }
  };

  child.stdout.on("data", onData);
  child.stderr.on("data", onData);

  child.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
