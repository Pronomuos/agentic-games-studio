import { spawn, type ChildProcess } from "node:child_process";
import { env } from "./env.js";

export interface OpenCodeMessageEnvelope {
  info: Record<string, unknown> & { id?: string; role?: string };
  parts: Array<Record<string, unknown> & { id?: string; type?: string }>;
}

export interface OpenCodeTraceContext {
  name: string;
  tags: string[];
  metadata: Record<string, unknown>;
}

let child: ChildProcess | null = null;
const baseUrl = `http://127.0.0.1:${env.opencodePort}`;

function headers() {
  return { "content-type": "application/json", "x-opencode-directory": env.workspaceDir };
}

async function isOpenCodeHealthy() {
  try {
    const health = await fetch(`${baseUrl}/global/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    return health.ok;
  } catch {
    return false;
  }
}

export async function ensureOpenCodeServer() {
  if (await isOpenCodeHealthy()) return;
  if (!child || child.exitCode !== null) {
    child = spawn(
      env.opencodeCommand,
      ["serve", "--hostname", "127.0.0.1", "--port", String(env.opencodePort)],
      {
        cwd: env.workspaceDir,
        stdio: ["ignore", "inherit", "inherit"],
        env: {
          ...process.env,
          OPENROUTER_API_KEY: env.openRouterApiKey,
          CHAT_TOOL_TOKEN: env.toolToken,
          CHAT_TOOL_URL: `http://127.0.0.1:${env.toolServerPort}`,
          XDG_DATA_HOME: env.opencodeDataDir,
          XDG_CONFIG_HOME: env.opencodeConfigDir,
          XDG_STATE_HOME: env.opencodeStateDir,
          XDG_CACHE_HOME: env.opencodeCacheDir,
          ...(env.langsmithTracing && env.langsmithApiKey
            ? {
                TRACE_TO_LANGSMITH: "true",
                LANGSMITH_API_KEY: env.langsmithApiKey,
                LANGSMITH_PROJECT: env.langsmithProject,
                LANGSMITH_OPENCODE_PROJECT: env.langsmithProject,
                LANGSMITH_OPENCODE_REDACT: "true",
                LANGSMITH_OPENCODE_METADATA: JSON.stringify({
                  platform: "flumen-games",
                  agent_kind: "chat",
                  service: "chat-agent",
                  environment: env.nodeEnv,
                }),
              }
            : { TRACE_TO_LANGSMITH: "false" }),
        },
      },
    );
  }
  const started = Date.now();
  while (Date.now() - started < 120_000) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    if (await isOpenCodeHealthy()) return;
  }
  throw new Error("Chat OpenCode server did not become healthy");
}

export function langsmithStatus() {
  return env.langsmithTracing && env.langsmithApiKey
    ? env.langsmithProject
    : "off";
}

export async function hasSession(sessionId: string) {
  const response = await fetch(`${baseUrl}/session/${sessionId}`, { headers: headers() });
  return response.ok;
}

export async function createSession(title: string): Promise<string> {
  const response = await fetch(`${baseUrl}/session`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ title: title.slice(0, 200) }),
  });
  if (!response.ok) throw new Error(`OpenCode create session failed: ${await response.text()}`);
  const data = (await response.json()) as { id?: string };
  if (!data.id) throw new Error("OpenCode create session returned no id");
  return data.id;
}

export async function sendPrompt(
  sessionId: string,
  text: string,
  traceContext?: OpenCodeTraceContext,
) {
  const response = await fetch(`${baseUrl}/session/${sessionId}/message`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      agent: "chat",
      model: {
        providerID: "openrouter",
        modelID: env.llmDefaultModel,
      },
      parts: [{
        type: "text",
        text,
        ...(traceContext
          ? { metadata: { flumen_trace: traceContext } }
          : {}),
      }],
    }),
    signal: AbortSignal.timeout(12 * 60_000),
  });
  if (!response.ok) throw new Error(`OpenCode message failed: ${await response.text()}`);
  return (await response.json()) as OpenCodeMessageEnvelope;
}

export async function getMessages(sessionId: string): Promise<OpenCodeMessageEnvelope[]> {
  const response = await fetch(`${baseUrl}/session/${sessionId}/message`, {
    headers: headers(),
  });
  if (!response.ok) throw new Error(`OpenCode messages failed: ${await response.text()}`);
  const data = (await response.json()) as OpenCodeMessageEnvelope[];
  return Array.isArray(data) ? data : [];
}
