import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  builderSessionExportKey,
  normalizeOpenCodeUsage,
} from "../packages/shared/src/index.js";

const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");

test("normalizes actual OpenCode cost into Agent Credits", () => {
  const usage = normalizeOpenCodeUsage(
    {
      providerID: "openai",
      modelID: "test-model",
      providerRequestId: "req_1",
      cost: 0.023,
      tokens: {
        input: 120,
        output: 40,
        cache: { read: 20, write: 10 },
      },
    },
    0.01,
  );
  assert.deepEqual(usage, {
    provider: "openai",
    model: "test-model",
    providerRequestId: "req_1",
    inputTokens: 120,
    outputTokens: 40,
    cacheReadTokens: 20,
    cacheWriteTokens: 10,
    costUsd: 0.023,
    credits: 3,
  });
});

test("ignores OpenCode messages without usage", () => {
  assert.equal(normalizeOpenCodeUsage({ role: "user" }, 0.01), null);
});

test("Builder session export uses a private stable object key", () => {
  assert.equal(
    builderSessionExportKey("game_123"),
    "sessions/game_123/builder-session.json",
  );
});

test("Chat Agent migration contains durable control-plane tables", () => {
  const migration = readFileSync(
    join(repoRoot, "packages/db/drizzle/0005_chat_agents.sql"),
    "utf8",
  );
  for (const table of [
    "conversations",
    "conversation_messages",
    "agent_instances",
    "agent_inbox",
    "agent_events",
    "telegram_outbox",
    "project_context",
    "usage_events",
  ]) {
    assert.match(migration, new RegExp(`CREATE TABLE "${table}"`));
  }
  assert.match(migration, /ALTER TABLE "agent_runs" ADD COLUMN "agent_instance_id"/);
  assert.match(migration, /conversation_messages_telegram_update_unique/);
  assert.match(migration, /agent_inbox_dedupe_unique/);
  assert.match(migration, /telegram_outbox_dedupe_unique/);
  assert.match(migration, /usage_events_billing_key_unique/);
});

test("Telegram text enters the durable Chat Agent pipeline", () => {
  const source = readFileSync(
    join(repoRoot, "apps/api/src/telegram/process-update.ts"),
    "utf8",
  );
  const inboundHandler = source.slice(0, source.indexOf("async function handleCallback"));
  assert.match(source, /createChatInboundActivation/);
  assert.match(source, /enqueueChatAgentRun/);
  assert.doesNotMatch(inboundHandler, /enqueueAgentRun\(/);
});

test("Builder restores and exports the native OpenCode session", () => {
  const source = readFileSync(
    join(repoRoot, "apps/worker/src/opencode.ts"),
    "utf8",
  );
  const runtimeSource = readFileSync(
    join(repoRoot, "apps/worker/src/agent/runtime.ts"),
    "utf8",
  );
  assert.match(source, /opencode import/);
  assert.match(runtimeSource, /exportSessionFromSandbox/);
  assert.match(runtimeSource, /builderRecoveryPrompt/);
});

test("Chat OpenCode native storage is mounted and uses all XDG directories", () => {
  const compose = readFileSync(
    join(repoRoot, "infra/docker-compose.prod.yml"),
    "utf8",
  );
  const source = readFileSync(
    join(repoRoot, "apps/chat-agent/src/opencode.ts"),
    "utf8",
  );
  assert.match(compose, /flumen_chat_agent:\/data\/chat-agent/);
  for (const variable of [
    "XDG_DATA_HOME",
    "XDG_CONFIG_HOME",
    "XDG_STATE_HOME",
    "XDG_CACHE_HOME",
  ]) {
    assert.match(source, new RegExp(variable));
  }
});

test("Chat OpenCode tools are versioned runtime assets, not generated source strings", () => {
  const workspace = readFileSync(
    join(repoRoot, "apps/chat-agent/src/workspace.ts"),
    "utf8",
  );
  assert.match(workspace, /copyFileSync/);
  assert.doesNotMatch(workspace, /export default tool\(/);
  for (const tool of [
    "send_message.ts",
    "talk_to_build_agent.ts",
    "wait.ts",
    "read_project_context.ts",
    "list_project_files.ts",
    "read_project_file.ts",
  ]) {
    assert.match(
      readFileSync(
        join(repoRoot, "apps/chat-agent/assets/tools", tool),
        "utf8",
      ),
      /export default tool\(/,
    );
  }
});
