import { execSync } from "node:child_process";
import type { AgentJobPayload } from "@flumen/shared";
import { RepositoryError } from "@flumen/repository";
import { notifyGameReady } from "../notify.js";
import { releaseArtifactUrl } from "@flumen/shared";
import {
  admitPendingInbox,
  appendAgentEvents,
  claimAgentRun,
  createChatNotification,
  createRelease,
  finishAgentRun,
  getAgentInstanceById,
  getAgentRunById,
  getGameById,
  getProjectContext,
  getReleaseBySourceRef,
  getOrCreateAgentInstance,
  markInboxProcessed,
  releaseAdmittedInbox,
  setDraftRelease,
  updateAgentSession,
  updateAgentRun,
  updateGameSandbox,
  upsertProjectContext,
  updateReleaseArtifactUrl,
} from "@flumen/db";
import type { Db } from "@flumen/db";
import { env } from "../env.js";
import {
  restoreOrCreateOpenCodeSession,
  runBuildWithRetry,
  runOpenCodePrompt,
  syncWorkspaceAgentConfig,
} from "../opencode.js";
import { uploadDistToR2 } from "../storage/releases.js";
import {
  createRunSandbox,
  downloadDistToHost,
  extendSandboxLifetime,
  pauseSandbox,
  runCommand,
} from "../sandbox/e2b.js";
import type { SandboxSession } from "../sandbox/e2b.js";
import { sandboxWorkspace } from "../sandbox/paths.js";
import {
  applyWorkspaceTarballToCheckout,
  exportWorkspaceTarballFromSandbox,
  hasGameWorkspaceArchive,
  restoreHostWorkspaceToSandbox,
  restoreGameWorkspaceToSandbox,
  saveGameWorkspaceFromHostDir,
  saveGameWorkspaceFromSandbox,
  seedTemplateWorkspace,
} from "../storage/workspace.js";
import {
  createMockSession,
  localBuild,
  localDistPath,
  seedLocalWorkspace,
} from "../sandbox/local.js";
import {
  assertLocalWorkspaceReady,
  assertSandboxWorkspaceReady,
} from "../sandbox/verify-workspace.js";
import { enqueueChatRun } from "../queue.js";
import {
  builderRecoveryPrompt,
  readLocalProjectContext,
  readSandboxProjectContext,
  type BuilderProjectContext,
  mirrorOpenCodeSession,
  persistBuilderSessionBestEffort,
} from "./runtime.js";
import {
  cleanupRepositoryRun,
  commitRepositoryRun,
  legacyArchiveEnabled,
  prepareRepositoryRun,
  type PreparedRepositoryRun,
} from "../repository.js";

function openCodeRunContext(
  job: AgentJobPayload,
  agentInstanceId: string,
  activationReason: string,
  activationAttempt: number,
) {
  return {
    gameId: job.gameId,
    runId: job.runId,
    agentInstanceId,
    activationReason,
    activationAttempt,
  };
}

export async function processAgentRun(
  db: Db,
  job: AgentJobPayload,
  retry: { attemptsMade: number; maxAttempts: number } = {
    attemptsMade: 0,
    maxAttempts: 1,
  },
) {
  const storedRun = await getAgentRunById(db, job.runId);
  if (!storedRun) throw new Error(`agent run ${job.runId} not found`);
  const builderAgent = storedRun.agentInstanceId
    ? await getAgentInstanceById(db, storedRun.agentInstanceId)
    : await getOrCreateAgentInstance(db, { kind: "builder", gameId: job.gameId });
  if (!builderAgent) throw new Error("builder agent not found");
  const workerId = `builder:${process.pid}`;
  const claimed = await claimAgentRun(db, {
    runId: job.runId,
    agentInstanceId: builderAgent.id,
    workerId,
    leaseMs: env.e2bSandboxTimeoutMs + 10 * 60_000,
  });
  if (!claimed) throw new Error("builder agent is busy; activation will retry");

  const inboxItems = await admitPendingInbox(db, builderAgent.id);
  await appendAgentEvents(db, {
    agentInstanceId: builderAgent.id,
    runId: job.runId,
    events: [
      {
        eventType: "activation_started",
        openCodePartId: `product:${job.runId}:attempt:${claimed.run.attempt}:started`,
        payload: {
          kind: "builder",
          reason: claimed.run.reason,
          attempt: claimed.run.attempt,
          inboxIds: inboxItems.map((item) => item.id),
        },
      },
    ],
  });
  const inboxPrompt = inboxItems
    .map((item) => {
      const payload = item.payload as { text?: unknown };
      return typeof payload?.text === "string" ? payload.text : "";
    })
    .filter(Boolean)
    .join("\n\n");
  if (inboxItems.length === 0 && storedRun.reason === "chat_delegation") {
    await appendAgentEvents(db, {
      agentInstanceId: builderAgent.id,
      runId: job.runId,
      events: [
        {
          eventType: "activation_coalesced",
          openCodePartId: `product:${job.runId}:coalesced`,
          payload: { kind: "builder", reason: "inbox_already_processed" },
        },
      ],
    });
    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: builderAgent.id,
      status: "succeeded",
    });
    return;
  }
  const prompt = inboxPrompt || job.prompt;

  const game = await getGameById(db, job.gameId);
  if (!game) {
    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: builderAgent.id,
      status: "failed",
      error: "game not found",
    });
    return;
  }
  const previousContext = await getProjectContext(db, job.gameId);

  let runSandboxId: string | null = null;
  let activeSession: SandboxSession | null = null;
  let completedSessionId: string | null = null;
  let completedReleaseId: string | null = null;
  let completedPreviewUrl: string | null = null;
  let runCreditsCharged = 0;
  let generatedContext: BuilderProjectContext | null = null;
  let sessionExportSaved = false;
  let repositoryRun: PreparedRepositoryRun | null = null;
  let resultRevision = job.runId;

  try {
    repositoryRun = await prepareRepositoryRun(db, {
      gameId: job.gameId,
      engine: game.engine,
      runId: job.runId,
      baseCommit: storedRun.baseCommit,
      resultCommit: storedRun.resultCommit,
    });
    if (storedRun.reason === "rollback" && storedRun.targetCommit) {
      if (!repositoryRun) throw new Error("rollback requires the Forgejo repository backend");
      const targetRelease = await getReleaseBySourceRef(
        db,
        job.gameId,
        storedRun.targetCommit,
      );
      if (!targetRelease) throw new Error("rollback source release was not found");
      resultRevision = await commitRepositoryRun(db, {
        ...repositoryRun,
        gameId: job.gameId,
        runId: job.runId,
        targetCommit: storedRun.targetCommit,
      });
      const recoveredRelease = repositoryRun.recoveredCommit
        ? await getReleaseBySourceRef(db, job.gameId, resultRevision)
        : null;
      const release = recoveredRelease ?? await createRelease(
          db,
          job.gameId,
          targetRelease.artifactUrl,
          resultRevision,
        );
      completedReleaseId = release.id;
      completedPreviewUrl = targetRelease.artifactUrl;
      await setDraftRelease(db, job.gameId, release.id, targetRelease.artifactUrl);
      await upsertProjectContext(db, job.gameId, {
        summary: previousContext?.summary ?? `Игра «${game.title}» на ${game.engine}`,
        mechanics: previousContext?.mechanics ?? [],
        latestChanges: [`Восстановлена версия ${storedRun.targetCommit.slice(0, 12)}`],
        knownIssues: previousContext?.knownIssues ?? [],
        currentRevision: resultRevision,
        currentReleaseId: release.id,
        previewUrl: targetRelease.artifactUrl,
      });
      await appendAgentEvents(db, {
        agentInstanceId: builderAgent.id,
        runId: job.runId,
        events: [{
          eventType: "rollback_succeeded",
          openCodePartId: `product:${job.runId}:rollback`,
          payload: {
            targetCommit: storedRun.targetCommit,
            resultCommit: resultRevision,
            releaseId: release.id,
          },
        }],
      });
      await markInboxProcessed(db, inboxItems.map((item) => item.id));
      await finishAgentRun(db, {
        runId: job.runId,
        agentInstanceId: builderAgent.id,
        status: "succeeded",
      });
      const chatActivation = await createChatNotification(db, {
        gameId: job.gameId,
        builderAgentId: builderAgent.id,
        messageType: "builder_completed",
        payload: {
          gameId: job.gameId,
          releaseId: release.id,
          previewUrl: targetRelease.artifactUrl,
          rollback: true,
        },
        dedupeKey: `builder:${job.runId}:completed`,
      });
      if (chatActivation) await enqueueChatRun(chatActivation);
      else await notifyGameReady({ telegramChatId: job.telegramChatId, gameId: job.gameId });
      return;
    }
    let previewUrl: string | null = null;
    let distPath: string;
    if (!env.e2bApiKey) {
      const workspace = repositoryRun?.checkout ?? await seedLocalWorkspace(job.gameId, game.engine);
      execSync("pnpm install", { cwd: workspace, stdio: "pipe" });
      assertLocalWorkspaceReady(workspace);
      const session = createMockSession(job.gameId, workspace);
      activeSession = session;
      if (!env.skipOpenCode && !repositoryRun?.recoveredCommit) {
        if (!env.llmProviderConfigured) {
          throw new Error(
            "OPENROUTER_API_KEY or LLM_PROVIDER_API_KEY is required for OpenCode",
          );
        }
        const runCtx = openCodeRunContext(
          job,
          builderAgent.id,
          claimed.run.reason,
          claimed.run.attempt,
        );
        const restored = await restoreOrCreateOpenCodeSession(
          session,
          job.gameId,
          game.title,
          runCtx,
        );
        const sessionId = restored.sessionId;
        completedSessionId = sessionId;
        await updateAgentSession(db, builderAgent.id, { openCodeSessionId: sessionId });
        const effectivePrompt = restored.restored
          ? prompt
          : await builderRecoveryPrompt(db, builderAgent.id, job.gameId, prompt);
        await runOpenCodePrompt(session, sessionId, effectivePrompt, runCtx);
        runCreditsCharged += await mirrorOpenCodeSession(
          db,
          builderAgent.id,
          job.runId,
          job.userId,
          sessionId,
          session,
        );
        await updateGameSandbox(db, job.gameId, session.sandboxId, sessionId);
      }
      await updateAgentRun(db, job.runId, { status: "building" });
      localBuild(workspace);
      if (legacyArchiveEnabled()) {
        await saveGameWorkspaceFromHostDir(workspace, job.gameId);
      }
      generatedContext = readLocalProjectContext(workspace);
      distPath = localDistPath(workspace);
      previewUrl = `${env.apiPublicUrl.replace(/\/$/, "")}/static/releases/preview-unavailable`;
      await updateGameSandbox(db, job.gameId, session.sandboxId, null);
    } else {
      await pauseSandbox(job.gameId, game.sandboxId);
      await updateGameSandbox(db, job.gameId, null, null);

      const session = await createRunSandbox(job.gameId);
      activeSession = session;
      runSandboxId = session.sandboxId;
      await extendSandboxLifetime(session);

      if (repositoryRun) {
        await restoreHostWorkspaceToSandbox(session, repositoryRun.checkout);
      } else if (await hasGameWorkspaceArchive(job.gameId)) {
        await restoreGameWorkspaceToSandbox(session, job.gameId);
      } else {
        await seedTemplateWorkspace(session, game.engine);
      }
      await syncWorkspaceAgentConfig(session);
      const install = await runCommand(
        session,
        `cd ${sandboxWorkspace()} && pnpm install`,
        180_000,
      );
      if (install.exitCode !== 0) {
        throw new Error(
          `pnpm install after seed failed: ${install.stderr.slice(-400)}`,
        );
      }
      await assertSandboxWorkspaceReady(session);

      let sessionId: string | null = null;
      if (!env.skipOpenCode && !repositoryRun?.recoveredCommit) {
        if (!env.llmProviderConfigured) {
          throw new Error(
            "OPENROUTER_API_KEY or LLM_PROVIDER_API_KEY is required for OpenCode",
          );
        }
        const runCtx = openCodeRunContext(
          job,
          builderAgent.id,
          claimed.run.reason,
          claimed.run.attempt,
        );
        const restored = await restoreOrCreateOpenCodeSession(
          session,
          job.gameId,
          game.title,
          runCtx,
        );
        sessionId = restored.sessionId;
        completedSessionId = sessionId;
        await updateAgentSession(db, builderAgent.id, { openCodeSessionId: sessionId });
        const effectivePrompt = restored.restored
          ? prompt
          : await builderRecoveryPrompt(db, builderAgent.id, job.gameId, prompt);
        await runOpenCodePrompt(session, sessionId, effectivePrompt, runCtx);
        await updateAgentRun(db, job.runId, { status: "building" });
        const build = await runBuildWithRetry(
          session,
          sessionId,
          runCtx,
        );
        if (!build.ok) {
          throw new Error(build.log.slice(-500));
        }
        runCreditsCharged += await mirrorOpenCodeSession(
          db,
          builderAgent.id,
          job.runId,
          job.userId,
          sessionId,
          session,
        );
      } else {
        await updateAgentRun(db, job.runId, { status: "building" });
        const build = await runCommand(
          session,
          `cd ${sandboxWorkspace()} && pnpm build`,
          180000,
        );
        if (build.exitCode !== 0) {
          throw new Error(`${build.stdout}\n${build.stderr}`.slice(-500));
        }
      }

      const workspaceTarball = await exportWorkspaceTarballFromSandbox(session);
      if (repositoryRun) {
        applyWorkspaceTarballToCheckout(workspaceTarball, repositoryRun.checkout);
      }
      if (legacyArchiveEnabled()) {
        await saveGameWorkspaceFromSandbox(session, job.gameId);
      }
      generatedContext = await readSandboxProjectContext(session);

      previewUrl = null;
      distPath = await downloadDistToHost(
        session,
        `/tmp/flumen-dist-${session.sandboxId}`,
      );
    }

    if (repositoryRun) {
      resultRevision = await commitRepositoryRun(db, {
        ...repositoryRun,
        gameId: job.gameId,
        runId: job.runId,
        targetCommit: storedRun.targetCommit,
      });
    }

    const recoveredRelease = repositoryRun?.recoveredCommit
      ? await getReleaseBySourceRef(db, job.gameId, resultRevision)
      : null;
    const placeholderUrl = releaseArtifactUrl(env.r2PublicBase, "pending");
    const release = recoveredRelease
      ?? await createRelease(db, job.gameId, placeholderUrl, resultRevision);
    completedReleaseId = release.id;
    const artifactUrl = !recoveredRelease || recoveredRelease.artifactUrl === placeholderUrl
      ? await uploadDistToR2(distPath, release.id)
      : recoveredRelease.artifactUrl;
    if (release.artifactUrl !== artifactUrl) {
      await updateReleaseArtifactUrl(db, release.id, artifactUrl);
    }

    await setDraftRelease(
      db,
      job.gameId,
      release.id,
      previewUrl ?? artifactUrl,
    );
    completedPreviewUrl = previewUrl ?? artifactUrl;
    await upsertProjectContext(db, job.gameId, {
      summary:
        generatedContext?.summary
        ?? previousContext?.summary
        ?? `Игра «${game.title}» на ${game.engine}`,
      mechanics: generatedContext?.mechanics ?? previousContext?.mechanics ?? [],
      latestChanges: generatedContext?.latestChanges ?? [prompt],
      knownIssues: generatedContext?.knownIssues ?? previousContext?.knownIssues ?? [],
      currentRevision: resultRevision,
      currentReleaseId: release.id,
      previewUrl: completedPreviewUrl,
    });

    if (!env.skipOpenCode && activeSession && completedSessionId) {
      sessionExportSaved = await persistBuilderSessionBestEffort(
        db,
        builderAgent.id,
        job.gameId,
        activeSession,
        completedSessionId,
      );
    }
    await updateAgentRun(db, job.runId, { creditsCharged: runCreditsCharged });
    await appendAgentEvents(db, {
      agentInstanceId: builderAgent.id,
      runId: job.runId,
      events: [
        {
          eventType: "activation_succeeded",
          openCodePartId: `product:${job.runId}:succeeded`,
          payload: {
            kind: "builder",
            releaseId: completedReleaseId,
            previewUrl: completedPreviewUrl,
            revision: resultRevision,
          },
        },
      ],
    });
    await markInboxProcessed(db, inboxItems.map((item) => item.id));
    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: builderAgent.id,
      status: "succeeded",
    });

    const chatActivation = await createChatNotification(db, {
      gameId: job.gameId,
      builderAgentId: builderAgent.id,
      messageType: "builder_completed",
      payload: {
        gameId: job.gameId,
        releaseId: completedReleaseId,
        previewUrl: completedPreviewUrl,
        openCodeSessionId: completedSessionId,
      },
      dedupeKey: `builder:${job.runId}:completed`,
    });
    if (chatActivation) {
      try {
        await enqueueChatRun(chatActivation);
      } catch (error) {
        // Completion is already durable; the Chat reconciler will enqueue it.
        console.error("[builder] chat completion enqueue deferred", chatActivation.runId, error);
      }
    } else {
      await notifyGameReady({ telegramChatId: job.telegramChatId, gameId: job.gameId });
    }
  } catch (err) {
    const message = err instanceof RepositoryError
      ? `${err.code}: ${err.message}`
      : err instanceof Error ? err.message : String(err);
    await appendAgentEvents(db, {
      agentInstanceId: builderAgent.id,
      runId: job.runId,
      events: [
        {
          eventType: "activation_failed",
          openCodePartId: `product:${job.runId}:attempt:${claimed.run.attempt}:failed`,
          payload: {
            kind: "builder",
            attempt: claimed.run.attempt,
            error: message.slice(0, 2000),
          },
        },
      ],
    });
    if (!env.skipOpenCode && activeSession && completedSessionId) {
      sessionExportSaved = await persistBuilderSessionBestEffort(
        db,
        builderAgent.id,
        job.gameId,
        activeSession,
        completedSessionId,
      );
    }
    await releaseAdmittedInbox(db, inboxItems.map((item) => item.id));
    await finishAgentRun(db, {
      runId: job.runId,
      agentInstanceId: builderAgent.id,
      status: "failed",
      error: message,
    });
    const isFinalAttempt = retry.attemptsMade + 1 >= retry.maxAttempts;
    if (isFinalAttempt) {
      const chatActivation = await createChatNotification(db, {
        gameId: job.gameId,
        builderAgentId: builderAgent.id,
        messageType: "builder_failed",
        payload: { gameId: job.gameId, error: message.slice(0, 2000) },
        dedupeKey: `builder:${job.runId}:failed`,
      });
      if (chatActivation) {
        try {
          await enqueueChatRun(chatActivation);
        } catch (error) {
          console.error("[builder] chat failure enqueue deferred", chatActivation.runId, error);
        }
      }
      else {
        await notifyGameReady({
          telegramChatId: job.telegramChatId,
          gameId: job.gameId,
          error: message,
        });
      }
    }
    throw err;
  } finally {
    if (
      !sessionExportSaved &&
      !env.skipOpenCode &&
      activeSession &&
      completedSessionId
    ) {
      await persistBuilderSessionBestEffort(
        db,
        builderAgent.id,
        job.gameId,
        activeSession,
        completedSessionId,
      );
    }
    if (env.e2bApiKey) {
      await pauseSandbox(job.gameId, runSandboxId);
      await updateGameSandbox(db, job.gameId, null, null);
    }
    cleanupRepositoryRun(repositoryRun);
  }
}
