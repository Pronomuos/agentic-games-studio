#!/usr/bin/env node
/**
 * One-off E2B repro: create sandbox, start OpenCode, POST /session + /message, print HTTP bodies.
 * Usage: node --env-file=.env scripts/debug-opencode-message.mjs
 */
import { Sandbox } from "e2b";

const apiKey = process.env.E2B_API_KEY?.trim();
if (!apiKey) {
  console.error("E2B_API_KEY required");
  process.exit(1);
}

const ws = "/home/user/workspace";
const model = process.env.LLM_DEFAULT_MODEL ?? "accounts/fireworks/models/glm-5p3-flash";
const withModelInJson = process.argv.includes("--model-in-json");

async function curl(sandbox, args) {
  const r = await sandbox.commands.run(`curl -sS ${args}`);
  return r.stdout + (r.stderr ? `\nSTDERR:${r.stderr}` : "");
}

const templateId = process.env.E2B_TEMPLATE_ID?.trim() || "flumen-game-sandbox";
const sandbox = await Sandbox.create(templateId, {
  apiKey,
  metadata: { gameId: "debug-opencode-message" },
});

try {
  await sandbox.commands.run(
    `cp -r /home/user/template/threejs/. ${ws}/`,
  );

  const ocCfg = {
    $schema: "https://opencode.ai/config.json",
    ...(withModelInJson ? { model } : {}),
  };
  await sandbox.commands.run(
    `cat > ${ws}/opencode.json <<'EOF'\n${JSON.stringify(ocCfg, null, 2)}\nEOF`,
  );

  await sandbox.commands.run(
    `pkill -f 'opencode serve' 2>/dev/null || true`,
  );
  await sandbox.commands.run(
    `cd ${ws} && OPENAI_API_KEY=sk-test OPENAI_BASE_URL=https://httpbin.org/status/200 OPENAI_MODEL=${model} opencode serve --hostname 0.0.0.0 --port 4096 >>/tmp/opencode.log 2>&1 &`,
  );
  await new Promise((r) => setTimeout(r, 6000));

  const healthCode = await curl(
    sandbox,
    "-o /dev/null -w '%{http_code}' http://127.0.0.1:4096/global/health",
  );
  console.log("health:", healthCode);
  const logAfterStart = (
    await sandbox.commands.run("tail -20 /tmp/opencode.log 2>/dev/null || true")
  ).stdout;
  console.log("log after start:", logAfterStart);
  if (!healthCode.includes("200")) {
    throw new Error(`OpenCode not healthy (health=${healthCode})`);
  }

  const createOut = await curl(
    sandbox,
    `-w '\\nHTTP:%{http_code}' -X POST http://127.0.0.1:4096/session -H 'Content-Type: application/json' -H 'x-opencode-directory: ${ws}' -d '{"title":"debug","directory":"${ws}"}'`,
  );
  console.log("create:", createOut.slice(0, 600));
  const sid = createOut.match(/"id":"(ses_[^"]+)"/)?.[1];
  if (!sid) throw new Error("no session id");

  const body = JSON.stringify({
    parts: [{ type: "text", text: "Say OK only" }],
    system: "Reply briefly",
    noReply: false,
  });
  const bodyB64 = Buffer.from(body).toString("base64");
  const msgOut = await sandbox.commands.run(
    `curl -sS -w '\\nHTTP:%{http_code}' -X POST 'http://127.0.0.1:4096/session/${sid}/message' -H 'Content-Type: application/json' -H 'x-opencode-directory: ${ws}' -d "$(printf '%s' '${bodyB64}' | base64 -d)"`,
  );
  console.log("message exit", msgOut.exitCode);
  console.log("message:", (msgOut.stdout + msgOut.stderr).slice(0, 1200));
  console.log("log tail:", (await sandbox.commands.run("tail -40 /tmp/opencode.log")).stdout);
} finally {
  await sandbox.kill();
}
