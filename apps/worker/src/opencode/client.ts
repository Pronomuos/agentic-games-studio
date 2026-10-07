import { env } from "../env.js";
import type { SandboxSession } from "../sandbox/e2b.js";
import {
  extendSandboxLifetime,
  runCommand,
  runCommandDetached,
  writeWorkspaceFiles,
} from "../sandbox/e2b.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveOpenAiCompatibleModelId,
  resolveOpenCodeModelCost,
} from "@flumen/shared";
import { liveEnv } from "../live-env.js";
import { buildOpenCodePromptPayload } from "./prompt.js";
import { buildWorkspaceOpenCodeConfig } from "./config.js";
import { sandboxWorkspace } from "../sandbox/paths.js";
import {
  readBuilderSessionExport,
  uploadSessionExportToSandbox,
} from "../storage/sessions.js";

const builderPromptPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../prompts/builder.md",
);
const visualDesignerPromptPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../prompts/visual-designer.md",
);
const patchedLangsmithTracerPath = fileURLToPath(
  new URL(
    "./dist/tracer.js",
    import.meta.resolve("@langchain/langsmith-opencode/package.json"),
  ),
);

const OPENCODE_BASE = `http://127.0.0.1:${env.opencodePort}`;

function workspaceOpenCodeJson(): string {
  const modelId = currentLlmModel();
  const modelCost = resolveOpenCodeModelCost(
    liveEnv("LLM_DEFAULT_MODEL", env.llmDefaultModel),
    llmProviderBaseUrl(),
  );
  const cfg = buildWorkspaceOpenCodeConfig({
    builderModelId: modelId,
    builderModelCost: modelCost,
    visualAgentEnabled: currentVisualAgentEnabled(),
    visualAgentModelId: currentVisualAgentModel(),
    visualAgentReasoningEffort: currentVisualAgentReasoningEffort(),
    visualAgentPrompt: currentVisualAgentEnabled()
      ? readFileSync(visualDesignerPromptPath, "utf8")
      : "",
    langsmithPluginEnabled: Boolean(
      env.langsmithTracing && env.langsmithApiKey,
    ),
  });
  return `${JSON.stringify(cfg, null, 2)}\n`;
}

function workspaceLangsmithJson(): string {
  return `${JSON.stringify(
    {
      enabled: Boolean(env.langsmithTracing && env.langsmithApiKey),
      project: env.langsmithProject,
    },
    null,
    2,
  )}\n`;
}

/** Refresh repo AGENTS.md / opencode.json after template restore or workspace archive. */
export async function syncWorkspaceAgentConfig(
  session: SandboxSession,
): Promise<void> {
  await syncWorkspaceOpenCodeConfig(session);
}

async function syncWorkspaceOpenCodeConfig(
  session: SandboxSession,
): Promise<void> {
  let agentsMd: string;
  try {
    agentsMd = readFileSync(builderPromptPath, "utf8");
  } catch {
    agentsMd = "# Flumen Games\nSee src/main.ts (Three.js starter).\n";
  }
  await writeWorkspaceFiles(session, [
    { path: "AGENTS.md", content: agentsMd },
    { path: "opencode.json", content: workspaceOpenCodeJson() },
    { path: ".opencode/langsmith.json", content: workspaceLangsmithJson() },
    {
      path: ".opencode/tools/report_to_chat.ts",
      content: `import { tool } from "@opencode-ai/plugin"

export default tool({
  description: "Send a progress update or a blocking question to the user's Chat Agent.",
  args: {
    type: tool.schema.enum(["progress", "question"]),
    text: tool.schema.string().min(1),
  },
  async execute(args, context) {
    const response = await fetch(process.env.FLUMEN_AGENT_CALLBACK_URL + "/internal/agents/builder-event", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": "Bearer " + process.env.FLUMEN_AGENT_CALLBACK_TOKEN,
      },
      body: JSON.stringify({
        gameId: process.env.FLUMEN_GAME_ID,
        type: args.type,
        text: args.text,
        sessionId: context.sessionID,
        messageId: context.messageID,
      }),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(text)
    return text
  },
})
`,
    },
  ]);
}

async function ensureLangsmithPluginInstalled(
  session: SandboxSession,
): Promise<void> {
  if (!env.langsmithTracing || !env.langsmithApiKey) {
    return;
  }
  const ws = sandboxWorkspace();
  const hasPlugin = await runCommand(
    session,
    `test -d ${ws}/node_modules/@langchain/langsmith-opencode`,
    CMD_SHORT_MS,
  );
  if (hasPlugin.exitCode !== 0) {
    console.warn("[opencode] LangSmith plugin missing — running pnpm install");
    const install = await runCommand(
      session,
      `cd ${ws} && pnpm install`,
      180_000,
    );
    if (install.exitCode !== 0) {
      console.warn(
        "[opencode] pnpm install for LangSmith plugin failed:",
        install.stderr.slice(-300),
      );
      return;
    }
  }

  // Game repositories intentionally do not carry Flumen infrastructure files.
  // Copy the pinned, reviewed plugin patch from the trusted Worker image after
  // dependency installation so Builder traces get the same per-turn metadata
  // as the persistent Chat Agent. node_modules is never returned to Forgejo.
  await session.sandbox.files.write(
    `${ws}/node_modules/@langchain/langsmith-opencode/dist/tracer.js`,
    readFileSync(patchedLangsmithTracerPath, "utf8"),
  );
}

async function logLangsmithPluginStatus(session: SandboxSession): Promise<void> {
  if (!env.langsmithTracing || !env.langsmithApiKey) {
    return;
  }
  const log = await runCommand(
    session,
    "grep -iE 'langsmith|plugin|@langchain/langsmith' /tmp/opencode.log 2>/dev/null | tail -15 || true",
    CMD_SHORT_MS,
  );
  const line = log.stdout.trim();
  if (line) {
    console.info("[opencode] langsmith log hints:", line.slice(0, 800));
  } else {
    console.warn(
      "[opencode] no LangSmith lines in opencode.log yet (traces appear after a completed agent turn)",
    );
  }
}
const CMD_SHORT_MS = 20_000;
const HEALTH_POLL_MS = 2_000;
const HEALTH_MAX_WAIT_MS = 120_000;

export interface OpenCodeRunContext {
  gameId?: string;
  runId?: string;
  agentInstanceId?: string;
  activationReason?: string;
  activationAttempt?: number;
}

function traceContext(cfg: OpenCodeRunContext, sessionId: string) {
  return {
    name: "Flumen · Builder Agent",
    tags: ["flumen", "builder-agent", env.nodeEnv],
    metadata: {
      platform: "flumen-games",
      service: "builder-worker",
      agent_kind: "builder",
      environment: env.nodeEnv,
      ...(cfg.runId ? { run_id: cfg.runId } : {}),
      ...(cfg.gameId ? { game_id: cfg.gameId } : {}),
      ...(cfg.agentInstanceId ? { agent_instance_id: cfg.agentInstanceId } : {}),
      ...(cfg.activationReason ? { activation_reason: cfg.activationReason } : {}),
      ...(cfg.activationAttempt !== undefined
        ? { activation_attempt: cfg.activationAttempt }
        : {}),
      opencode_session_id: sessionId,
    },
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function opencodeDirectoryHeader(): string {
  const dir = sandboxWorkspace().replace(/'/g, `'\\''`);
  return `-H 'x-opencode-directory: ${dir}'`;
}

function opencodeAuthHeader(bearerToken?: string): string {
  if (!bearerToken?.trim()) {
    return "";
  }
  const token = bearerToken.replace(/'/g, `'\\''`);
  return `-H 'Authorization: Bearer ${token}'`;
}

/** POST JSON to OpenCode (no curl -f — we need error bodies). */
async function opencodePostJson(
  session: SandboxSession,
  path: string,
  body: unknown,
  maxTimeSec: number,
  cmdTimeoutMs: number,
  bearerToken?: string,
): Promise<{
  exitCode: number;
  httpStatus: number;
  body: string;
  stderr: string;
}> {
  // Recovery prompts can exceed the process argument limit when embedded in
  // `curl -d`. E2B's file API keeps the JSON out of the shell command.
  const writtenBody = await session.sandbox.files.write(
    `${sandboxWorkspace()}/.opencode/flumen-request.json`,
    JSON.stringify(body),
  );
  const res = await runCommand(
    session,
    `curl -sS --max-time ${maxTimeSec} -w '\\n__HTTP_CODE__:%{http_code}' -X POST '${OPENCODE_BASE}${path}' -H 'Content-Type: application/json' ${opencodeDirectoryHeader()} ${opencodeAuthHeader(bearerToken)} --data-binary @${shellQuote(writtenBody.path)}`,
    cmdTimeoutMs,
  );
  const raw = `${res.stdout}\n${res.stderr}`;
  const match = raw.match(/__HTTP_CODE__:(\d+)\s*$/);
  const httpStatus = match ? Number(match[1]) : 0;
  const bodyText = raw.replace(/\n__HTTP_CODE__:\d+\s*$/, "").trim();
  return {
    exitCode: res.exitCode,
    httpStatus,
    body: bodyText,
    stderr: res.stderr,
  };
}

async function warmUpOpenCodeProject(session: SandboxSession): Promise<void> {
  const workspace = sandboxWorkspace();
  await runCommand(
    session,
    `curl -sS --max-time 20 '${OPENCODE_BASE}/project/current' -H 'x-opencode-directory: ${workspace.replace(/'/g, `'\\''`)}' >/dev/null || true`,
    CMD_SHORT_MS,
  );
}

function llmProviderApiKey(): string {
  return liveEnv("LLM_PROVIDER_API_KEY", env.llmProviderApiKey);
}

function llmProviderBaseUrl(): string {
  return liveEnv(
    "LLM_PROVIDER_BASE_URL",
    env.llmProviderBaseUrl,
  ).replace(/\/$/, "");
}

export function currentLlmModel(): string {
  const model = liveEnv("LLM_DEFAULT_MODEL", env.llmDefaultModel);
  return resolveOpenAiCompatibleModelId(model, llmProviderBaseUrl());
}

export function currentVisualAgentEnabled(): boolean {
  const value = liveEnv(
    "VISUAL_AGENT_ENABLED",
    env.visualAgentEnabled ? "true" : "false",
  ).toLowerCase();
  return value === "1" || value === "true";
}

export function currentVisualAgentModel(): string {
  return liveEnv("VISUAL_AGENT_MODEL", env.visualAgentModel).replace(
    /^openrouter\//,
    "",
  );
}

function currentVisualAgentReasoningEffort(): "low" | "medium" | "high" {
  const effort = liveEnv(
    "VISUAL_AGENT_REASONING_EFFORT",
    env.visualAgentReasoningEffort,
  );
  return effort === "low" || effort === "high" ? effort : "medium";
}

function builderAgentSelection() {
  return {
    agent: "build",
    model: {
      providerID: "openai",
      modelID: currentLlmModel(),
    },
  } as const;
}

function opencodeServeEnv(cfg: OpenCodeRunContext): string {
  const apiKey = llmProviderApiKey();
  if (!apiKey) {
    throw new Error(
      "LLM_PROVIDER_API_KEY is required for the Builder OpenCode agent",
    );
  }
  const parts = [
    `OPENAI_API_KEY=${shellQuote(apiKey)}`,
    `OPENAI_BASE_URL=${shellQuote(llmProviderBaseUrl())}`,
    `OPENAI_MODEL=${shellQuote(currentLlmModel())}`,
    `FLUMEN_AGENT_CALLBACK_URL=${shellQuote(env.apiPublicUrl.replace(/\/$/, ""))}`,
    `FLUMEN_AGENT_CALLBACK_TOKEN=${shellQuote(env.agentCallbackToken)}`,
  ];
  if (currentVisualAgentEnabled()) {
    const openRouterApiKey = liveEnv(
      "OPENROUTER_API_KEY",
      env.openRouterApiKey,
    );
    if (!openRouterApiKey) {
      throw new Error(
        "OPENROUTER_API_KEY is required when VISUAL_AGENT_ENABLED is true",
      );
    }
    parts.push(`OPENROUTER_API_KEY=${shellQuote(openRouterApiKey)}`);
  }
  if (cfg.gameId) parts.push(`FLUMEN_GAME_ID=${shellQuote(cfg.gameId)}`);
  if (env.langsmithTracing && env.langsmithApiKey) {
    parts.push(`TRACE_TO_LANGSMITH=${shellQuote("true")}`);
    parts.push(`LANGSMITH_API_KEY=${shellQuote(env.langsmithApiKey)}`);
    parts.push(`LANGSMITH_PROJECT=${shellQuote(env.langsmithProject)}`);
    if (cfg.gameId || cfg.runId) {
      parts.push(
        `LANGSMITH_OPENCODE_METADATA=${shellQuote(
          JSON.stringify({
            platform: "flumen-games",
            agent_kind: "builder",
            service: "builder-worker",
            environment: env.nodeEnv,
            game_id: cfg.gameId,
            run_id: cfg.runId,
          }),
        )}`,
      );
    }
  }
  return parts.join(" ");
}

/** Restart OpenCode so LangSmith env/metadata and plugins apply for this run. */
export async function restartOpenCodeForRun(
  session: SandboxSession,
  cfg: OpenCodeRunContext,
): Promise<void> {
  await syncWorkspaceOpenCodeConfig(session);
  await ensureLangsmithPluginInstalled(session);
  await runCommand(
    session,
    `pkill -f 'opencode serve' 2>/dev/null || true`,
    CMD_SHORT_MS,
  );
  await new Promise((r) => setTimeout(r, 800));
  await ensureOpenCodeRunning(session, cfg);
  await warmUpOpenCodeProject(session);
  await new Promise((r) => setTimeout(r, 1500));
  await logLangsmithPluginStatus(session);
}

async function isOpenCodeHealthy(session: SandboxSession): Promise<boolean> {
  const res = await runCommand(
    session,
    `curl -sf --max-time 5 ${OPENCODE_BASE}/global/health >/dev/null`,
    CMD_SHORT_MS,
  );
  return res.exitCode === 0;
}

export async function ensureOpenCodeRunning(
  session: SandboxSession,
  cfg: OpenCodeRunContext,
): Promise<void> {
  if (await isOpenCodeHealthy(session)) {
    return;
  }

  const serveEnv = opencodeServeEnv(cfg);
  await runCommand(
    session,
    `pkill -f 'opencode serve' 2>/dev/null || true`,
    CMD_SHORT_MS,
  );
  await runCommandDetached(
    session,
    `cd ${sandboxWorkspace()} && ${serveEnv} opencode serve --hostname 0.0.0.0 --port ${env.opencodePort} >>/tmp/opencode.log 2>&1`,
  );
  await new Promise((r) => setTimeout(r, 1500));

  const started = Date.now();
  while (Date.now() - started < HEALTH_MAX_WAIT_MS) {
    if (await isOpenCodeHealthy(session)) {
      return;
    }
    await new Promise((r) => setTimeout(r, HEALTH_POLL_MS));
  }

  const log = await runCommand(
    session,
    "tail -100 /tmp/opencode.log 2>/dev/null || echo '(no opencode log)'",
    CMD_SHORT_MS,
  );
  throw new Error(
    `OpenCode did not start within ${HEALTH_MAX_WAIT_MS / 1000}s: ${log.stdout.slice(-2500)}`,
  );
}

export async function createOpenCodeSession(
  session: SandboxSession,
  title: string,
  cfg: OpenCodeRunContext,
): Promise<string> {
  await restartOpenCodeForRun(session, cfg);

  let lastError = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    const directory = sandboxWorkspace();
    const bodies: unknown[] = [
      { title: title.slice(0, 200), directory },
      { title: title.slice(0, 200) },
      {},
    ];
    for (const body of bodies) {
      const res = await opencodePostJson(
        session,
        "/session",
        body,
        30,
        45_000,
      );
      if (res.exitCode === 0 && res.httpStatus >= 200 && res.httpStatus < 300) {
        const parsed = JSON.parse(res.body || "{}") as { id?: string };
        if (parsed.id) {
          return parsed.id;
        }
        lastError = `missing id in response: ${res.body.slice(0, 400)}`;
      } else {
        lastError = `curl exit ${res.exitCode}, HTTP ${res.httpStatus}: ${res.body.slice(0, 600) || res.stderr.slice(0, 400) || "no output"}`;
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  const log = await runCommand(
    session,
    "tail -80 /tmp/opencode.log 2>/dev/null || echo '(no opencode log)'",
    CMD_SHORT_MS,
  );
  throw new Error(
    `OpenCode POST /session failed: ${lastError}\n${log.stdout.slice(-1500)}`,
  );
}

/** Restore the portable Builder session in a fresh sandbox, falling back to a new session. */
export async function restoreOrCreateOpenCodeSession(
  session: SandboxSession,
  gameId: string,
  title: string,
  cfg: OpenCodeRunContext,
): Promise<{ sessionId: string; restored: boolean }> {
  const exported = await readBuilderSessionExport(gameId);
  if (exported?.length) {
    try {
      await restartOpenCodeForRun(session, cfg);
      const path = await uploadSessionExportToSandbox(session, exported);
      const imported = await runCommand(
        session,
        `cd ${sandboxWorkspace()} && opencode import ${shellQuote(path)}`,
        180_000,
      );
      const match = `${imported.stdout}\n${imported.stderr}`.match(
        /Imported session:\s*([A-Za-z0-9_-]+)/i,
      );
      if (imported.exitCode === 0 && match?.[1]) {
        await restartOpenCodeForRun(session, cfg);
        return { sessionId: match[1], restored: true };
      }
      console.warn(
        "[opencode] session import failed, creating a recovery session:",
        `${imported.stdout}\n${imported.stderr}`.slice(-800),
      );
    } catch (error) {
      console.warn("[opencode] session restore failed, creating a recovery session", error);
    }
  }
  return {
    sessionId: await createOpenCodeSession(session, title, cfg),
    restored: false,
  };
}

export interface OpenCodeMessageEnvelope {
  info: Record<string, unknown> & { id?: string; role?: string };
  parts: Array<Record<string, unknown> & { id?: string; type?: string }>;
}

export interface OpenCodeChildSession {
  id: string;
  parentID?: string;
  title?: string;
}

export async function getOpenCodeMessages(
  session: SandboxSession,
  sessionId: string,
): Promise<OpenCodeMessageEnvelope[]> {
  const result = await runCommand(
    session,
    `curl -sf --max-time 60 '${OPENCODE_BASE}/session/${sessionId}/message' ${opencodeDirectoryHeader()}`,
    90_000,
  );
  if (result.exitCode !== 0) {
    throw new Error(`Could not mirror OpenCode session: ${result.stderr.slice(-500)}`);
  }
  const parsed = JSON.parse(result.stdout || "[]") as OpenCodeMessageEnvelope[];
  return Array.isArray(parsed) ? parsed : [];
}

export async function getOpenCodeChildSessions(
  session: SandboxSession,
  sessionId: string,
): Promise<OpenCodeChildSession[]> {
  const result = await runCommand(
    session,
    `curl -sf --max-time 60 '${OPENCODE_BASE}/session/${sessionId}/children' ${opencodeDirectoryHeader()}`,
    90_000,
  );
  if (result.exitCode !== 0) {
    throw new Error(
      `Could not list OpenCode child sessions: ${result.stderr.slice(-500)}`,
    );
  }
  const parsed = JSON.parse(result.stdout || "[]") as OpenCodeChildSession[];
  return Array.isArray(parsed)
    ? parsed.filter((child) => typeof child.id === "string")
    : [];
}

async function postOpenCodePromptBody(
  session: SandboxSession,
  sessionId: string,
  body: ReturnType<typeof buildOpenCodePromptPayload>,
): Promise<void> {
  const curlMaxSec = Math.min(
    env.opencodeMessageMaxSec,
    Math.max(600, Math.floor(env.e2bSandboxTimeoutMs / 1000) - 120),
  );
  const e2bCmdTimeoutMs = curlMaxSec * 1000 + 60_000;

  const messagePaths = [`/session/${sessionId}/message`];
  const bodies = [body];

  let lastError = "";
  let sent = false;
  outer: for (const payload of bodies) {
    for (const path of messagePaths) {
      const res = await opencodePostJson(
        session,
        path,
        payload,
        curlMaxSec,
        e2bCmdTimeoutMs,
      );
      if (
        res.exitCode === 0 &&
        res.httpStatus >= 200 &&
        res.httpStatus < 300
      ) {
        sent = true;
        break outer;
      }
      lastError = `POST ${path}: HTTP ${res.httpStatus || "?"} ${res.body.slice(0, 800) || res.stderr.slice(0, 400)}`;
      if ([404, 405, 415, 422, 500, 502, 503].includes(res.httpStatus)) {
        continue;
      }
      break outer;
    }
  }
  if (!sent) {
    const log = await runCommand(
      session,
      "tail -200 /tmp/opencode.log 2>/dev/null || echo '(no opencode log)'",
      CMD_SHORT_MS,
    );
    throw new Error(
      `OpenCode message failed: ${lastError}\n${log.stdout.slice(-3000)}`,
    );
  }

  await waitForOpenCodeSessionIdle(session, sessionId);
  await logOpenCodeSessionDiff(session, sessionId);
}

/** Blocks until OpenCode finishes the turn (reliable vs prompt_async + /session/status). */
export async function runOpenCodePrompt(
  session: SandboxSession,
  sessionId: string,
  prompt: string,
  cfg: OpenCodeRunContext,
): Promise<void> {
  await extendSandboxLifetime(session);
  await ensureOpenCodeRunning(session, cfg);

  await postOpenCodePromptBody(
    session,
    sessionId,
    buildOpenCodePromptPayload(
      prompt,
      traceContext(cfg, sessionId),
      // Restored sessions may otherwise retain a model selected by an earlier deployment.
      builderAgentSelection(),
    ),
  );
}

/** OpenCode /message may return before the agent loop is idle; wait so build sees final files. */
async function waitForOpenCodeSessionIdle(
  session: SandboxSession,
  sessionId: string,
): Promise<void> {
  const maxWaitSec = Math.min(
    env.opencodeMessageMaxSec,
    Math.max(600, Math.floor(env.e2bSandboxTimeoutMs / 1000) - 120),
  );
  const waitPaths = [
    `/session/${sessionId}/wait`,
    `/api/session/${sessionId}/wait`,
  ];
  let lastErr = "";
  for (const path of waitPaths) {
    const res = await runCommand(
      session,
      `curl -sS --max-time ${maxWaitSec} -o /dev/null -w '%{http_code}' -X POST '${OPENCODE_BASE}${path}' -H 'Content-Type: application/json' ${opencodeDirectoryHeader()}`,
      maxWaitSec * 1000 + 60_000,
    );
    const code = res.stdout.trim();
    if (res.exitCode === 0 && (code === "204" || code === "200")) {
      return;
    }
    lastErr = `POST ${path}: curl exit ${res.exitCode}, HTTP ${code || "?"}`;
    if (code === "404" || code === "405") {
      continue;
    }
  }

  console.warn(
    `[opencode] session wait unavailable (${lastErr}); falling back to idle poll`,
  );
  const pollStarted = Date.now();
  const pollMaxMs = maxWaitSec * 1000;
  let lastSummary = "";
  while (Date.now() - pollStarted < pollMaxMs) {
    const list = await runCommand(
      session,
      `curl -sf --max-time 15 '${OPENCODE_BASE}/session' ${opencodeDirectoryHeader()}`,
      CMD_SHORT_MS,
    );
    if (list.exitCode === 0) {
      try {
        const sessions = JSON.parse(list.stdout) as Array<{
          id?: string;
          summary?: { files?: number; additions?: number };
        }>;
        const current = sessions.find((s) => s.id === sessionId);
        const files = current?.summary?.files ?? 0;
        const additions = current?.summary?.additions ?? 0;
        const summaryKey = `${files}:${additions}`;
        if (summaryKey === lastSummary && files + additions > 0) {
          await new Promise((r) => setTimeout(r, 3000));
          return;
        }
        lastSummary = summaryKey;
      } catch {
        /* ignore parse errors */
      }
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
}

async function logOpenCodeSessionDiff(
  session: SandboxSession,
  sessionId: string,
): Promise<void> {
  const diff = await runCommand(
    session,
    `curl -sf --max-time 30 '${OPENCODE_BASE}/session/${sessionId}/diff' ${opencodeDirectoryHeader()}`,
    CMD_SHORT_MS,
  );
  if (diff.exitCode !== 0) {
    console.warn("[opencode] could not fetch session diff", diff.stderr.slice(0, 200));
    return;
  }
  const trimmed = diff.stdout.trim();
  if (!trimmed || trimmed === "[]") {
    console.warn(
      "[opencode] session diff empty — agent may not have edited files before build",
    );
  } else {
    console.info("[opencode] session diff", trimmed.slice(0, 1500));
  }
}

export async function runBuildWithRetry(
  session: SandboxSession,
  sessionId: string,
  cfg: OpenCodeRunContext,
  maxAttempts = 3,
): Promise<{ ok: boolean; log: string }> {
  let lastLog = "";
  for (let i = 0; i < maxAttempts; i++) {
    const build = await runCommand(
      session,
      `cd ${sandboxWorkspace()} && pnpm install && pnpm build`,
      180000,
    );
    lastLog = `${build.stdout}\n${build.stderr}`;
    if (build.exitCode === 0) {
      return { ok: true, log: lastLog };
    }
    await runOpenCodePrompt(
      session,
      sessionId,
      `pnpm build failed. Fix errors:\n${lastLog.slice(-4000)}`,
      cfg,
    );
  }
  return { ok: false, log: lastLog };
}
