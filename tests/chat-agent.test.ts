import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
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

test("Chat Agent keeps talk_to_build_agent and sends a game-design brief", () => {
  const instructions = readFileSync(
    join(repoRoot, "apps/chat-agent/prompts/chat-agent.md"),
    "utf8",
  );
  const tool = readFileSync(
    join(repoRoot, "apps/chat-agent/assets/tools/talk_to_build_agent.ts"),
    "utf8",
  );
  const runtime = readFileSync(
    join(repoRoot, "apps/chat-agent/src/opencode.ts"),
    "utf8",
  );
  assert.match(instructions, /player fantasy/);
  assert.match(instructions, /core gameplay loop/);
  assert.match(instructions, /Acceptance criteria/);
  assert.match(instructions, /list_project_files/);
  assert.match(instructions, /Implementation sequence/);
  assert.match(instructions, /File plan/);
  assert.match(instructions, /src\/game\/state\.ts/);
  assert.match(tool, /talk-to-build-agent/);
  assert.match(tool, /detailed, self-contained game-design and implementation plan/);
  assert.match(tool, /concrete file paths and responsibilities/);
  assert.match(runtime, /agent: "chat"/);
  assert.match(runtime, /providerID: "openrouter"/);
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
  assert.doesNotMatch(inboundHandler, /agentCredits/);
  assert.doesNotMatch(inboundHandler, /outOfCreditsMessage/);
});

test("Builder restores and exports the native OpenCode session", () => {
  const source = readFileSync(
    join(repoRoot, "apps/worker/src/opencode/client.ts"),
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

test("Builder completion keeps routing metadata without exposing an HTML preview URL", () => {
  const workerSource = readFileSync(
    join(repoRoot, "apps/worker/src/agent/run.ts"),
    "utf8",
  );
  const chatSource = readFileSync(
    join(repoRoot, "apps/chat-agent/src/chat-run.ts"),
    "utf8",
  );
  const notifications = workerSource
    .split('messageType: "builder_completed"')
    .slice(1)
    .map((source) => source.slice(0, source.indexOf("dedupeKey:")));
  assert.ok(notifications.length >= 2);
  for (const notification of notifications) {
    assert.doesNotMatch(notification, /previewUrl/);
  }
  assert.match(chatSource, /payload\?\.gameId/);
  assert.match(chatSource, /game-ready-ui:\$\{completion\.id\}/);
  assert.ok(
    chatSource.indexOf("await enqueueGameReadyUiMessage(db")
      < chatSource.indexOf("await markInboxProcessed(db"),
    "ready UI must be queued before its inbox message is marked processed",
  );
});

test("Chat Agent addresses independent games with explicit game_id", () => {
  const workspace = readFileSync(
    join(repoRoot, "apps/chat-agent/src/workspace.ts"),
    "utf8",
  );
  const server = readFileSync(
    join(repoRoot, "apps/chat-agent/src/tool-server.ts"),
    "utf8",
  );
  const gameTools = readFileSync(
    join(repoRoot, "apps/chat-agent/src/game-tools.ts"),
    "utf8",
  );
  const dbGames = readFileSync(
    join(repoRoot, "packages/db/src/repos/games.ts"),
    "utf8",
  );
  const instructions = readFileSync(
    join(repoRoot, "apps/chat-agent/prompts/chat-agent.md"),
    "utf8",
  );
  const telegram = readFileSync(
    join(repoRoot, "apps/api/src/telegram/process-update.ts"),
    "utf8",
  );
  const talkTool = readFileSync(
    join(repoRoot, "apps/chat-agent/assets/tools/talk_to_build_agent.ts"),
    "utf8",
  );
  const rpc = readFileSync(
    join(repoRoot, "apps/chat-agent/assets/rpc.ts"),
    "utf8",
  );

  assert.match(workspace, /"create_game\.ts"/);
  assert.match(workspace, /"list_games\.ts"/);
  assert.match(talkTool, /game_id: tool\.schema\.string/);
  assert.match(gameTools, /createGameForChatAgent/);
  assert.match(gameTools, /listGamesByOwner/);
  assert.match(gameTools, /gameId: game\.id/);
  assert.match(server, /body\.toolCallId \?\? body\.messageId/);
  assert.match(rpc, /toolCallId: context\.callID/);
  assert.match(dbGames, /chat-message:\$\{source\.id\}/);
  assert.match(dbGames, /eq\(agentInbox\.status, "admitted"\)/);
  assert.match(instructions, /source_message_id/);
  assert.match(instructions, /at most one new game/);
  assert.match(instructions, /ask which one to start with/);
  assert.doesNotMatch(telegram, /ACTIVE_GAME_KEY/);
  assert.doesNotMatch(telegram, /inferEngineFromPrompt/);
});

test("multi-game migration removes active routing and adds idempotent creation", () => {
  const migration = readFileSync(
    join(repoRoot, "packages/db/drizzle/0007_multi_game_chat.sql"),
    "utf8",
  );
  const schema = readFileSync(
    join(repoRoot, "packages/db/src/schema.ts"),
    "utf8",
  );
  assert.match(migration, /ADD COLUMN "creation_key"/);
  assert.match(migration, /games_creation_key_unique/);
  assert.match(migration, /DROP COLUMN "active_game_id"/);
  assert.match(schema, /creationKey: text\("creation_key"\)\.unique\(\)/);
  assert.doesNotMatch(schema, /activeGameId/);
});

test("game keyboards do not contain Undo or Share buttons", () => {
  const source = readFileSync(
    join(repoRoot, "packages/telegram/src/keyboards.ts"),
    "utf8",
  );
  assert.doesNotMatch(source, /text: "Undo"/);
  assert.doesNotMatch(source, /text: "↗ Share"/);
  assert.match(source, /rows\.push\(\[\{ text: "Publish"/);
  assert.doesNotMatch(source, /if \(!published\)/);
});

test("published keyboard copies the share link without a Play button", () => {
  const source = readFileSync(
    join(repoRoot, "packages/telegram/src/keyboards.ts"),
    "utf8",
  );
  const published = source.slice(
    source.indexOf("export function publishedKeyboard"),
    source.indexOf("export function addCreditsKeyboard"),
  );
  assert.match(published, /copy_text: \{ text: shareUrl \}/);
  assert.doesNotMatch(published, /▶ Play/);
});

test("Chat Agent suppresses fallback text while waiting for builder events", () => {
  const source = readFileSync(
    join(repoRoot, "apps/chat-agent/src/chat-run.ts"),
    "utf8",
  );
  assert.match(source, /!builderCompleted &&/);
  assert.match(source, /!toolNames\.includes\("wait"\)/);
});

test("large Builder payloads use the binary sandbox file API", () => {
  const sessionStorage = readFileSync(
    join(repoRoot, "apps/worker/src/storage/sessions.ts"),
    "utf8",
  );
  const workspaceStorage = readFileSync(
    join(repoRoot, "apps/worker/src/storage/workspace.ts"),
    "utf8",
  );

  assert.match(sessionStorage, /sandbox\.files\.write\(\s*remoteJson/);
  assert.match(workspaceStorage, /sandbox\.files\.write\(\s*remoteTgz/);
  assert.match(sessionStorage, /return written\.path/);
  assert.match(workspaceStorage, /return written\.path/);
  assert.doesNotMatch(sessionStorage, /flumen-opencode-session\.b64/);
  assert.doesNotMatch(workspaceStorage, /flumen-ws-restore\.b64/);
});

test("OpenCode request bodies are streamed from E2B files instead of shell arguments", () => {
  const source = readFileSync(
    join(repoRoot, "apps/worker/src/opencode/client.ts"),
    "utf8",
  );
  assert.match(source, /sandbox\.files\.write\(/);
  assert.match(source, /--data-binary @\$\{shellQuote\(writtenBody\.path\)\}/);
  assert.doesNotMatch(source, /payloadB64/);
});

test("agent retries clear terminal timestamps and preserve durable project context", () => {
  const dbSource = readFileSync(
    join(repoRoot, "packages/db/src/repos/agents/core.ts"),
    "utf8",
  );
  const workerSource = readFileSync(
    join(repoRoot, "apps/worker/src/agent/run.ts"),
    "utf8",
  );
  const claim = dbSource.slice(
    dbSource.indexOf("export async function claimAgentRun"),
    dbSource.indexOf("export async function finishAgentRun"),
  );
  assert.match(claim, /finishedAt: null/);
  assert.match(workerSource, /generatedContext\?\.mechanics \?\? previousContext\?\.mechanics/);
  assert.match(workerSource, /generatedContext\?\.knownIssues \?\? previousContext\?\.knownIssues/);
});

test("Production worker resolves game templates inside its image", () => {
  const compose = readFileSync(
    join(repoRoot, "infra/docker-compose.prod.yml"),
    "utf8",
  );
  const dockerfile = readFileSync(
    join(repoRoot, "infra/Dockerfile.worker"),
    "utf8",
  );
  assert.match(dockerfile, /COPY templates \.\/templates/);
  assert.match(compose, /TEMPLATES_ROOT: \/app\/templates/);
});

test("Builder cleanup only kills the sandbox owned by that run", () => {
  const e2b = readFileSync(join(repoRoot, "apps/worker/src/sandbox/e2b.ts"), "utf8");
  assert.match(e2b, /session\.sandboxId === id/);
  assert.match(e2b, /localSessions\.get\(gameId\)\?\.sandboxId === session\.sandboxId/);
  assert.doesNotMatch(e2b, /if \(session\) \{\s*await session\.sandbox\.kill\(\)/);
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
  assert.match(source, /AbortSignal\.timeout\(5_000\)/);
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
    const source = readFileSync(
      join(repoRoot, "apps/chat-agent/assets/tools", tool),
      "utf8",
    );
    assert.match(source, /export default tool\(/);
    assert.match(source, /from "\.\.\/lib\/rpc"/);
  }
});

test("Chat activation detects tools across the complete OpenCode response turn", () => {
  const source = readFileSync(
    join(repoRoot, "apps/chat-agent/src/chat-run.ts"),
    "utf8",
  );
  assert.match(source, /const responseParentId = response\.info\.parentID/);
  assert.match(source, /message\.info\.parentID === responseParentId/);
  assert.match(source, /turnMessages\s*\.flatMap\(\(message\) => message\.parts\)/);
});

test("Chat and Builder OpenCode runs are traced to LangSmith with agent metadata", () => {
  const chatWorkspace = readFileSync(
    join(repoRoot, "apps/chat-agent/src/workspace.ts"),
    "utf8",
  );
  const chatRuntime = readFileSync(
    join(repoRoot, "apps/chat-agent/src/opencode.ts"),
    "utf8",
  );
  const builderRuntime = readFileSync(
    join(repoRoot, "apps/worker/src/opencode/client.ts"),
    "utf8",
  );
  const chatRun = readFileSync(
    join(repoRoot, "apps/chat-agent/src/chat-run.ts"),
    "utf8",
  );
  const builderRun = readFileSync(
    join(repoRoot, "apps/worker/src/agent/run.ts"),
    "utf8",
  );
  const patchedTracer = readFileSync(
    join(repoRoot, "patches/@langchain__langsmith-opencode@0.1.0.patch"),
    "utf8",
  );
  const workerDockerfile = readFileSync(
    join(repoRoot, "infra/Dockerfile.worker"),
    "utf8",
  );
  const chatPackage = readFileSync(
    join(repoRoot, "apps/chat-agent/package.json"),
    "utf8",
  );

  assert.match(chatPackage, /@langchain\/langsmith-opencode/);
  assert.match(chatWorkspace, /import\.meta\.resolve\("@langchain\/langsmith-opencode"\)/);
  assert.match(chatRuntime, /LANGSMITH_OPENCODE_METADATA/);
  assert.match(chatRuntime, /agent_kind: "chat"/);
  assert.match(builderRuntime, /agent_kind: "builder"/);
  assert.match(builderRuntime, /game_id: cfg\.gameId/);
  assert.match(builderRuntime, /run_id: cfg\.runId/);
  assert.match(chatRun, /name: "Flumen · Chat Agent"/);
  assert.match(chatRun, /conversation_id: conversation\.id/);
  assert.match(chatRun, /run_id: job\.runId/);
  assert.match(builderRun, /activationReason/);
  assert.match(builderRuntime, /name: "Flumen · Builder Agent"/);
  assert.match(builderRuntime, /agent_instance_id/);
  assert.match(patchedTracer, /metadata\?\.flumen_trace/);
  assert.match(patchedTracer, /turnTraceContext\.name/);
  assert.match(builderRuntime, /patchedLangsmithTracerPath/);
  assert.match(builderRuntime, /node_modules\/@langchain\/langsmith-opencode\/dist\/tracer\.js/);
  assert.match(workerDockerfile, /COPY patches \.\/patches/);
});

test("patched LangSmith OpenCode tracer applies per-turn Flumen correlation", async () => {
  const tracerModule = await import(pathToFileURL(join(
    repoRoot,
    "apps/chat-agent/node_modules/@langchain/langsmith-opencode/dist/tracer.js",
  )).href) as {
    OpenCodeSessionTracer: new (config: unknown, input: unknown) => {
      sendTrace(sessionId: string, runs: unknown[]): Promise<void>;
    };
  };
  const created: Array<Record<string, any>> = [];
  const tracer = new tracerModule.OpenCodeSessionTracer(
    { enabled: true, project: "test", redact: false },
    {
      tracingEnabled: true,
      client: { createRun: async (run: Record<string, any>) => void created.push(run) },
    },
  );
  const tokens = { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } };
  await tracer.sendTrace("ses_test", [
    {
      info: { role: "user", id: "msg_user", time: { created: 1_000 } },
      parts: [{
        id: "prt_user",
        type: "text",
        text: "hello",
        metadata: {
          flumen_trace: {
            name: "Flumen · Chat Agent",
            tags: ["flumen", "chat-agent"],
            metadata: { run_id: "run_test", conversation_id: "conv_test" },
          },
        },
      }],
    },
    {
      info: {
        role: "assistant",
        id: "msg_assistant",
        parentID: "msg_user",
        time: { created: 1_100 },
        providerID: "openai",
        modelID: "glm",
        tokens,
      },
      parts: [
        { id: "prt_text", type: "text", text: "hi", time: { start: 1_100, end: 1_200 } },
        {
          id: "prt_finish",
          type: "step-finish",
          reason: "stop",
          tokens,
          time: { start: 1_200, end: 1_201 },
        },
      ],
    },
  ]);

  const root = created.find((run) => run.parent_run_id == null);
  assert.equal(root?.name, "Flumen · Chat Agent");
  assert.deepEqual(root?.tags, ["flumen", "chat-agent"]);
  assert.equal(root?.extra?.metadata?.run_id, "run_test");
  assert.equal(root?.extra?.metadata?.conversation_id, "conv_test");
  assert.equal(root?.extra?.metadata?.thread_id, "ses_test");
  assert.equal(root?.extra?.metadata?.turn_id, "msg_user");
});
