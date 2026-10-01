import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "@flumen/db";
import {
  appendAgentEvents,
  getProjectContext,
  listRecentAgentEvents,
  recordUsageAndCharge,
  updateAgentSession,
} from "@flumen/db";
import { newId, normalizeOpenCodeUsage } from "@flumen/shared";
import { env } from "../env.js";
import {
  getOpenCodeChildSessions,
  getOpenCodeMessages,
  type OpenCodeMessageEnvelope,
} from "../opencode/client.js";
import {
  exportSessionFromSandbox,
  writeBuilderSessionExport,
} from "../storage/sessions.js";
import type { SandboxSession } from "../sandbox/e2b.js";
import { readWorkspaceFile } from "../sandbox/e2b.js";

export interface BuilderProjectContext {
  summary: string;
  mechanics: string[];
  latestChanges: string[];
  knownIssues: string[];
}

function parseProjectContext(raw: string): BuilderProjectContext | null {
  try {
    const value = JSON.parse(raw) as Partial<BuilderProjectContext>;
    if (typeof value.summary !== "string") return null;
    const strings = (input: unknown) =>
      Array.isArray(input)
        ? input.filter((item): item is string => typeof item === "string")
        : [];
    return {
      summary: value.summary,
      mechanics: strings(value.mechanics),
      latestChanges: strings(value.latestChanges),
      knownIssues: strings(value.knownIssues),
    };
  } catch {
    return null;
  }
}

export function readLocalProjectContext(workspace: string) {
  const path = join(workspace, ".flumen", "context.json");
  return existsSync(path) ? parseProjectContext(readFileSync(path, "utf8")) : null;
}

export async function readSandboxProjectContext(session: SandboxSession) {
  try {
    return parseProjectContext(
      await readWorkspaceFile(session, ".flumen/context.json"),
    );
  } catch {
    return null;
  }
}

export async function builderRecoveryPrompt(
  db: Db,
  agentInstanceId: string,
  gameId: string,
  prompt: string,
) {
  const [context, events] = await Promise.all([
    getProjectContext(db, gameId),
    listRecentAgentEvents(db, agentInstanceId, 60),
  ]);
  if (!context && events.length === 0) return prompt;
  return [
    "The native OpenCode session could not be restored. Recover continuity from the durable context below.",
    `Project context: ${JSON.stringify(context ?? { available: false })}`,
    `Recent trajectory: ${JSON.stringify(
      events.map((event) => ({
        type: event.eventType,
        role: event.role,
        payload: event.payload,
      })),
    )}`,
    `New request: ${prompt}`,
  ].join("\n\n");
}

export async function mirrorOpenCodeSession(
  db: Db,
  agentInstanceId: string,
  runId: string,
  userId: string,
  sessionId: string,
  session: SandboxSession,
) {
  const mirroredSessions: Array<{
    id: string;
    agentRole: "builder" | "visual_designer" | "subagent";
    messages: OpenCodeMessageEnvelope[];
  }> = [{
    id: sessionId,
    agentRole: "builder",
    messages: await getOpenCodeMessages(session, sessionId),
  }];

  try {
    const children = await getOpenCodeChildSessions(session, sessionId);
    for (const child of children) {
      try {
        const messages = await getOpenCodeMessages(session, child.id);
        const declaredAgent = messages
          .map((message) => message.info.agent)
          .find((agent): agent is string => typeof agent === "string");
        const isVisualDesigner =
          declaredAgent === "visual-designer" ||
          child.title?.toLowerCase().includes("visual-designer") === true;
        mirroredSessions.push({
          id: child.id,
          agentRole: isVisualDesigner ? "visual_designer" : "subagent",
          messages,
        });
      } catch (error) {
        console.warn(
          `[builder] could not mirror OpenCode child session ${child.id}`,
          error,
        );
      }
    }
  } catch (error) {
    // Mirroring must never repeat an already-paid model turn. The parent
    // remains durable and a later reconciliation can retry child discovery.
    console.warn("[builder] could not list OpenCode child sessions", error);
  }

  const events = mirroredSessions.flatMap((mirrored) =>
    mirrored.messages.flatMap((message) => {
      const messageId =
        typeof message.info.id === "string" ? message.info.id : null;
      const role =
        typeof message.info.role === "string" ? message.info.role : null;
      const child = mirrored.id !== sessionId;
      return [
        {
          eventType: child ? "opencode_child_message" : "opencode_message",
          role,
          openCodeSessionId: mirrored.id,
          openCodeMessageId: messageId,
          openCodePartId: messageId ? `message:${messageId}` : null,
          payload: {
            ...message.info,
            flumenAgentRole: mirrored.agentRole,
            rootOpenCodeSessionId: sessionId,
          },
        },
        ...message.parts.map((part, index) => ({
          eventType: `${child ? "opencode_child_part" : "opencode_part"}:${
            typeof part.type === "string" ? part.type : "unknown"
          }`,
          role,
          openCodeSessionId: mirrored.id,
          openCodeMessageId: messageId,
          openCodePartId:
            typeof part.id === "string"
              ? part.id
              : `${messageId ?? "message"}:part:${index}`,
          payload: {
            ...part,
            flumenAgentRole: mirrored.agentRole,
            rootOpenCodeSessionId: sessionId,
          },
        })),
      ];
    }),
  );
  await appendAgentEvents(db, { agentInstanceId, runId, events });

  let charged = 0;
  for (const mirrored of mirroredSessions) {
    for (const message of mirrored.messages) {
      if (
        message.info.role !== "assistant" ||
        typeof message.info.id !== "string"
      ) {
        continue;
      }
      const usage = normalizeOpenCodeUsage(message.info, env.usdPerAgentCredit);
      if (!usage) continue;
      const created = await recordUsageAndCharge(db, {
        id: newId("use"),
        userId,
        agentInstanceId,
        runId,
        ...usage,
        billingKey: `opencode:${mirrored.id}:${message.info.id}`,
      });
      if (created) charged += usage.credits;
    }
  }
  return charged;
}

export async function persistBuilderSessionBestEffort(
  db: Db,
  agentInstanceId: string,
  gameId: string,
  session: SandboxSession,
  sessionId: string,
): Promise<boolean> {
  try {
    const exported = await exportSessionFromSandbox(session, sessionId);
    const exportRef = await writeBuilderSessionExport(gameId, exported);
    await updateAgentSession(db, agentInstanceId, { sessionExportRef: exportRef });
    return true;
  } catch (error) {
    console.warn("[builder] OpenCode session export failed", error);
    return false;
  }
}
