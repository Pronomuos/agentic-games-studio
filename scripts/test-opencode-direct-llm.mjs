#!/usr/bin/env node
/**
 * E2B smoke: OpenCode → Fireworks (or any OPENAI-compatible base) with no API gateway.
 * Usage: node --env-file=.env scripts/test-opencode-direct-llm.mjs
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Sandbox } from "e2b";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function llmApiKey() {
  return (
    process.env.LLM_PROVIDER_API_KEY?.trim() ||
    process.env.OPENROUTER_API_KEY?.trim() ||
    ""
  );
}

function llmBaseUrl() {
  return (
    process.env.LLM_PROVIDER_BASE_URL?.trim() ||
    "https://openrouter.ai/api/v1"
  ).replace(/\/$/, "");
}

function llmModel() {
  const raw = (
    process.env.LLM_DEFAULT_MODEL?.trim() || "glm-5p3-flash"
  );
  if (llmBaseUrl().includes("fireworks.ai") && !raw.startsWith("accounts/")) {
    return `accounts/fireworks/models/${raw}`;
  }
  return raw;
}

function shellQuote(v) {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

const e2bKey = process.env.E2B_API_KEY?.trim();
const providerKey = llmApiKey();
if (!e2bKey) {
  console.error("E2B_API_KEY required");
  process.exit(1);
}
if (!providerKey) {
  console.error("LLM_PROVIDER_API_KEY or OPENROUTER_API_KEY required");
  process.exit(1);
}

const ws = process.env.SANDBOX_WORKSPACE_DIR?.trim() || "/home/user/workspace";
const templateId = process.env.E2B_TEMPLATE_ID?.trim() || "flumen-game-sandbox";
const opencodePort = process.env.OPENCODE_PORT?.trim() || "4096";
const base = `http://127.0.0.1:${opencodePort}`;
const model = llmModel();
const openAiBase = llmBaseUrl();

console.log("[test] provider base:", openAiBase);
console.log("[test] model:", model);

let agentsMd = "# Test\nEdit src/main.ts when asked.\n";
try {
  agentsMd = readFileSync(join(repoRoot, "infra/e2b/AGENTS.md"), "utf8");
} catch {
  /* ignore */
}

const sandbox = await Sandbox.create(templateId, {
  apiKey: e2bKey,
  metadata: { gameId: "test-opencode-direct-llm" },
  timeoutMs: 45 * 60 * 1000,
});

async function sh(cmd, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 300_000;
  try {
    const r = await sandbox.commands.run(cmd, { timeoutMs });
    if (r.exitCode !== 0 && !opts.tolerateFailure) {
      throw new Error(
        `command failed (${r.exitCode}): ${cmd.slice(0, 120)}\n${r.stderr.slice(-800)}`,
      );
    }
    return r;
  } catch (err) {
    const result = err?.result;
    if (result && opts.tolerateFailure) {
      return {
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? String(result.error ?? err),
        exitCode: result.exitCode ?? -1,
      };
    }
    throw err;
  }
}

try {
  await sh(
    `cp -r /home/user/template/threejs/. ${ws}/ && cd ${ws} && pnpm install`,
    { timeoutMs: 180_000 },
  );

  await sh(
    `cat > ${ws}/AGENTS.md <<'EOF'\n${agentsMd}\nEOF`,
  );
  const modelKey = model.includes("/") ? model.slice(model.lastIndexOf("/") + 1) : model;
  const opencodeCfg = {
    $schema: "https://opencode.ai/config.json",
    model: `openai/${modelKey}`,
    provider: {
      openai: {
        models: {
          [modelKey]: { modelID: model },
        },
      },
    },
  };
  await sh(
    `cat > ${ws}/opencode.json <<'EOF'\n${JSON.stringify(opencodeCfg, null, 2)}\nEOF`,
  );

  const serveEnv = [
    `OPENAI_API_KEY=${shellQuote(providerKey)}`,
    `OPENAI_BASE_URL=${shellQuote(openAiBase)}`,
    `OPENAI_MODEL=${shellQuote(model)}`,
  ].join(" ");

  await sh(`pkill -f 'opencode serve' 2>/dev/null || true`, {
    tolerateFailure: true,
  });
  await sandbox.commands.run(
    `cd ${ws} && ${serveEnv} opencode serve --hostname 0.0.0.0 --port ${opencodePort} >>/tmp/opencode.log 2>&1`,
    { background: true, timeoutMs: 0 },
  );
  await new Promise((r) => setTimeout(r, 8000));

  const health = await sh(
    `curl -sf --max-time 10 ${base}/global/health >/dev/null && echo OK || echo FAIL`,
    { tolerateFailure: true },
  );
  if (!health.stdout.includes("OK")) {
    const log = await sh("tail -60 /tmp/opencode.log", { tolerateFailure: true });
    throw new Error(`OpenCode unhealthy\n${log.stdout}`);
  }
  console.log("[test] OpenCode healthy");

  const create = await sh(
    `curl -sS -w '\\nHTTP:%{http_code}' -X POST '${base}/session' -H 'Content-Type: application/json' -H 'x-opencode-directory: ${ws}' -d '{"title":"direct-llm-test","directory":"${ws}"}'`,
  );
  const sid = create.stdout.match(/"id":"(ses_[^"]+)"/)?.[1];
  if (!sid) {
    throw new Error(`no session id in: ${create.stdout.slice(0, 500)}`);
  }
  console.log("[test] session:", sid);

  const prompt =
    "Add as the very first line of src/main.ts exactly: // direct-fireworks-test — then stop.";
  const body = JSON.stringify({
    parts: [{ type: "text", text: prompt }],
    noReply: false,
  });
  const bodyB64 = Buffer.from(body).toString("base64");
  const msgMaxSec = Number(process.env.OPENCODE_MESSAGE_MAX_SEC || 900);

  console.log("[test] POST /message (may take several minutes)...");
  const msg = await sh(
    `curl -sS --max-time ${msgMaxSec} -w '\\nHTTP:%{http_code}' -X POST '${base}/session/${sid}/message' -H 'Content-Type: application/json' -H 'x-opencode-directory: ${ws}' -d "$(printf '%s' '${bodyB64}' | base64 -d)"`,
    { timeoutMs: (msgMaxSec + 60) * 1000, tolerateFailure: true },
  );
  console.log("[test] message response (truncated):", msg.stdout.slice(0, 1500));

  const wait = await sh(
    `curl -sS --max-time ${msgMaxSec} -o /dev/null -w '%{http_code}' -X POST '${base}/session/${sid}/wait' -H 'Content-Type: application/json' -H 'x-opencode-directory: ${ws}'`,
    { timeoutMs: (msgMaxSec + 60) * 1000, tolerateFailure: true },
  );
  console.log("[test] wait HTTP:", wait.stdout.trim());

  const diff = await sh(
    `curl -sf --max-time 30 '${base}/session/${sid}/diff' || echo '[]'`,
    { tolerateFailure: true },
  );
  console.log("[test] session diff:", diff.stdout.slice(0, 2000));

  const main = await sh(`head -5 ${ws}/src/main.ts`, { tolerateFailure: true });
  console.log("[test] src/main.ts head:\n", main.stdout);

  const logTail = await sh(
    "tail -80 /tmp/opencode.log | grep -iE 'error|400|401|422|429|fail|fireworks|responses' || tail -40 /tmp/opencode.log",
    { tolerateFailure: true },
  );
  console.log("[test] opencode.log hints:\n", logTail.stdout);

  const ok =
    diff.stdout.includes("main.ts") ||
    main.stdout.includes("direct-fireworks-test");
  console.log(ok ? "\n[test] PASS — file changed" : "\n[test] FAIL — no edit detected");
  process.exitCode = ok ? 0 : 1;
} finally {
  await sandbox.kill();
}
