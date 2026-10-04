import {
  newId,
  normalizeOpenCodeUsage,
  type ChatAgentJobPayload,
} from "@flumen/shared";
import type { Db } from "@flumen/db";
import {
  admitPendingInbox,
  appendAgentEvents,
  claimAgentRun,
  enqueueTelegramOutbox,
  finishAgentRun,
  getAgentInstanceById,
  getConversationById,
  listRecentAgentEvents,
  markInboxProcessed,
  recordUsageAndCharge,
  releaseAdmittedInbox,
  updateAgentSession,
  updateAgentRun,
} from "@flumen/db";
import { env } from "./env.js";
import { enqueueGameReadyUiMessage } from "./game-ready-ui.js";
import {
  createSession,
  ensureOpenCodeServer,
  getMessages,
  hasSession,
  sendPrompt,
  type OpenCodeMessageEnvelope,
} from "./opencode.js";

export async function processChatRun(
  db: Db,
  job: ChatAgentJobPayload,
  retry: { attemptsMade: number; maxAttempts: number },
) {
  const claimed = await claimAgentRun(db, {
    runId: job.runId,
    agentInstanceId: job.agentInstanceId,
    workerId: `chat:${process.pid}`,
    leaseMs: env.leaseMs,
  });
  if (!claimed) throw new Error("chat agent is busy; activation will retry");
  const agent = await getAgentInstanceById(db, job.agentInstanceId);
  if (!agent?.conversationId) {
    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: job.agentInstanceId,
      status: "failed",
      error: "chat agent has no conversation",
    });
    throw new Error("chat agent has no conversation");
  }
  const conversation = await getConversationById(db, agent.conversationId);
  if (!conversation) {
    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: agent.id,
      status: "failed",
      error: "conversation not found",
    });
    throw new Error("conversation not found");
  }
  const inbox = await admitPendingInbox(db, agent.id);

  try {
    await appendAgentEvents(db, {
      agentInstanceId: agent.id,
      runId: job.runId,
      events: [
        {
          eventType: "activation_started",
          openCodePartId: `product:${job.runId}:attempt:${claimed.run.attempt}:started`,
          payload: {
            kind: "chat",
            reason: claimed.run.reason,
            attempt: claimed.run.attempt,
            inboxIds: inbox.map((item) => item.id),
          },
        },
      ],
    });
    if (inbox.length === 0) {
      await appendAgentEvents(db, {
        agentInstanceId: agent.id,
        runId: job.runId,
        events: [
          {
            eventType: "activation_coalesced",
            openCodePartId: `product:${job.runId}:coalesced`,
            payload: { kind: "chat", reason: "inbox_already_processed" },
          },
        ],
      });
      await finishAgentRun(db, {
        runId: job.runId,
        agentInstanceId: agent.id,
        status: "succeeded",
      });
      return;
    }
    await ensureOpenCodeServer();
    let sessionId = agent.openCodeSessionId;
    let recovered = false;
    if (!sessionId || !(await hasSession(sessionId))) {
      sessionId = await createSession(`Flumen chat ${conversation.id}`);
      recovered = Boolean(agent.openCodeSessionId);
      await updateAgentSession(db, agent.id, { openCodeSessionId: sessionId });
    }

    const recoveryEvents = recovered
      ? await listRecentAgentEvents(db, agent.id, 60)
      : [];
    const prompt = buildActivationPrompt(
      inbox,
      recovered,
      recoveryEvents,
    );
    const response = await sendPrompt(sessionId, prompt, {
      name: "Flumen · Chat Agent",
      tags: ["flumen", "chat-agent", env.nodeEnv],
      metadata: {
        platform: "flumen-games",
        service: "chat-agent",
        agent_kind: "chat",
        environment: env.nodeEnv,
        run_id: job.runId,
        agent_instance_id: agent.id,
        conversation_id: conversation.id,
        activation_reason: claimed.run.reason,
        activation_attempt: claimed.run.attempt,
        opencode_session_id: sessionId,
      },
    });
    const messages = await getMessages(sessionId);
    const creditsCharged = await mirrorSession(
      db,
      agent.id,
      job.runId,
      conversation.userId,
      sessionId,
      messages,
    );
    await updateAgentRun(db, job.runId, { creditsCharged });

    // OpenCode returns the final assistant message from the turn. Tool calls made
    // earlier in the same turn are separate assistant messages with the same
    // parent user message, so inspect the whole turn before deciding whether a
    // fallback Telegram response is needed.
    const responseParentId = response.info.parentID;
    const turnMessages =
      typeof responseParentId === "string"
        ? messages.filter(
            (message) =>
              message.info.role === "assistant" &&
              message.info.parentID === responseParentId,
          )
        : [response];
    const toolNames = turnMessages
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool")
      .map((part) => (typeof part.tool === "string" ? part.tool : ""));
    const builderCompletions = inbox.filter(
      (item) => item.messageType === "builder_completed",
    );
    const builderCompleted = builderCompletions.length > 0;
    if (
      !builderCompleted &&
      !toolNames.includes("send_message") &&
      !toolNames.includes("wait")
    ) {
      const fallbackText = response.parts
        .filter((part) => part.type === "text" && typeof part.text === "string")
        .map((part) => String(part.text))
        .join("\n")
        .trim();
      if (fallbackText) {
        await enqueueTelegramOutbox(db, {
          conversationId: conversation.id,
          text: fallbackText,
          openCodeMessageId:
            typeof response.info.id === "string" ? response.info.id : null,
          dedupeKey: `chat-fallback:${sessionId}:${String(response.info.id ?? job.runId)}`,
        });
      }
    }

    const finalStatus = toolNames.includes("wait") ? "waiting" : "succeeded";
    await appendAgentEvents(db, {
      agentInstanceId: agent.id,
      runId: job.runId,
      events: [
        {
          eventType: `activation_${finalStatus}`,
          openCodePartId: `product:${job.runId}:${finalStatus}`,
          payload: { kind: "chat", toolNames },
        },
      ],
    });
    for (const completion of builderCompletions) {
      const payload = completion.payload && typeof completion.payload === "object"
        ? completion.payload as Record<string, unknown>
        : null;
      const gameId = typeof payload?.gameId === "string" ? payload.gameId : null;
      if (!gameId) continue;
      await enqueueGameReadyUiMessage(db, {
        conversationId: conversation.id,
        gameId,
        dedupeKey: `game-ready-ui:${completion.id}`,
      });
    }

    await markInboxProcessed(db, inbox.map((item) => item.id));

    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: agent.id,
      status: finalStatus,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await appendAgentEvents(db, {
      agentInstanceId: agent.id,
      runId: job.runId,
      events: [
        {
          eventType: "activation_failed",
          openCodePartId: `product:${job.runId}:attempt:${claimed.run.attempt}:failed`,
          payload: { kind: "chat", attempt: claimed.run.attempt, error: message.slice(0, 2000) },
        },
      ],
    });
    await releaseAdmittedInbox(db, inbox.map((item) => item.id));
    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: agent.id,
      status: "failed",
      error: message,
    });
    if (retry.attemptsMade + 1 >= retry.maxAttempts) {
      await enqueueTelegramOutbox(db, {
        conversationId: conversation.id,
        text: "Не удалось обработать сообщение. Попробуйте ещё раз чуть позже.",
        dedupeKey: `chat:${job.runId}:failed`,
      });
    }
    throw error;
  }
}

function buildActivationPrompt(
  inbox: Array<{ id: string; messageType: string; payload: unknown; createdAt: Date }>,
  recovered: boolean,
  recoveryEvents: Array<{ eventType: string; role: string | null; payload: unknown }>,
) {
  return [
    recovered
      ? "The previous runtime session was unavailable. Continue using the supplied durable context."
      : "Process the newly admitted durable inbox messages.",
    ...(recovered
      ? [
          `Recent durable trajectory: ${JSON.stringify(
            recoveryEvents.map((event) => ({
              type: event.eventType,
              role: event.role,
              payload: event.payload,
            })),
          )}`,
        ]
      : []),
    `Inbox: ${JSON.stringify(
      inbox.map((item) => ({
        id: item.id,
        type: item.messageType,
        payload: item.payload,
        createdAt: item.createdAt.toISOString(),
      })),
    )}`,
    "Decide whether to answer naturally, create one game for a user_message Inbox item using its id as create_game.source_message_id, continue one existing game using its game_id, start implementation with talk_to_build_agent, or wait. Use list_games when the intended existing game is not unambiguous. Games with origin=external are uploaded by the user's connected coding agent through the Mini App; never send them to the internal Builder or claim you can edit their source. Before internal implementation, inspect that same game's project context and repository, then send a detailed private game-design and implementation plan with an ordered sequence, concrete file paths, integration points, invariants, and acceptance criteria. Treat builder_* event names, Inbox ids, and all game_ids as private implementation details and never expose them to the user.",
  ].join("\n\n");
}

async function mirrorSession(
  db: Db,
  agentInstanceId: string,
  runId: string,
  userId: string,
  sessionId: string,
  messages: OpenCodeMessageEnvelope[],
) {
  const events = messages.flatMap((message) => {
    const messageId = typeof message.info.id === "string" ? message.info.id : null;
    const role = typeof message.info.role === "string" ? message.info.role : null;
    return [
      {
        eventType: "opencode_message",
        role,
        openCodeSessionId: sessionId,
        openCodeMessageId: messageId,
        openCodePartId: messageId ? `message:${messageId}` : null,
        payload: message.info,
      },
      ...message.parts.map((part, index) => ({
        eventType: `opencode_part:${typeof part.type === "string" ? part.type : "unknown"}`,
        role,
        openCodeSessionId: sessionId,
        openCodeMessageId: messageId,
        openCodePartId:
          typeof part.id === "string" ? part.id : `${messageId ?? "message"}:part:${index}`,
        payload: part,
      })),
    ];
  });
  await appendAgentEvents(db, { agentInstanceId, runId, events });
  let charged = 0;
  for (const message of messages) {
    if (message.info.role !== "assistant" || typeof message.info.id !== "string") continue;
    const usage = normalizeOpenCodeUsage(message.info, env.usdPerAgentCredit);
    if (!usage) continue;
    const created = await recordUsageAndCharge(db, {
      id: newId("use"),
      userId,
      agentInstanceId,
      runId,
      ...usage,
      billingKey: `opencode:${sessionId}:${message.info.id}`,
    });
    if (created) charged += usage.credits;
  }
  return charged;
}
