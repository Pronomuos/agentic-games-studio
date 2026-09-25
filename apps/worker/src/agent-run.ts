import { execSync } from "node:child_process";
import type { AgentJobPayload } from "@flumen/shared";
import { notifyGameReady } from "./notify.js";
import { releaseArtifactUrl } from "@flumen/shared";
import {
  createRelease,
  deductCredits,
  getGameById,
  setDraftRelease,
  updateAgentRun,
  updateGameSandbox,
  updateReleaseArtifactUrl,
} from "@flumen/db";
import type { Db } from "@flumen/db";
import { env } from "./env.js";
import {
  createOpenCodeSession,
  runBuildWithRetry,
  runOpenCodePrompt,
  syncWorkspaceAgentConfig,
} from "./opencode.js";
import { uploadDistToR2 } from "./r2.js";
import {
  createRunSandbox,
  downloadDistToHost,
  extendSandboxLifetime,
  pauseSandbox,
  runCommand,
} from "./sandbox/e2b.js";
import { sandboxWorkspace } from "./sandbox/paths.js";
import {
  hasGameWorkspaceArchive,
  restoreGameWorkspaceToSandbox,
  saveGameWorkspaceFromHostDir,
  saveGameWorkspaceFromSandbox,
  seedTemplateWorkspace,
} from "./workspace-archive.js";
import {
  createMockSession,
  localBuild,
  localDistPath,
  seedLocalWorkspace,
} from "./sandbox/local.js";
import {
  assertLocalWorkspaceReady,
  assertSandboxWorkspaceReady,
} from "./sandbox/verify-workspace.js";

const CREDIT_COST = 5;

function openCodeRunContext(job: AgentJobPayload) {
  return { gameId: job.gameId, runId: job.runId };
}

export async function processAgentRun(db: Db, job: AgentJobPayload) {
  await updateAgentRun(db, job.runId, { status: "running" });

  const game = await getGameById(db, job.gameId);
  if (!game) {
    await updateAgentRun(db, job.runId, {
      status: "failed",
      error: "game not found",
      finishedAt: new Date(),
    });
    return;
  }

  let runSandboxId: string | null = null;

  try {
    let previewUrl: string | null = null;
    let distPath: string;
    if (!env.e2bApiKey) {
      const workspace = await seedLocalWorkspace(job.gameId, game.engine);
      execSync("pnpm install", { cwd: workspace, stdio: "pipe" });
      assertLocalWorkspaceReady(workspace);
      const session = createMockSession(job.gameId, workspace);
      if (!env.skipOpenCode) {
        if (!env.llmProviderConfigured) {
          throw new Error(
            "OPENROUTER_API_KEY or LLM_PROVIDER_API_KEY is required for OpenCode",
          );
        }
        const runCtx = openCodeRunContext(job);
        const sessionId = await createOpenCodeSession(session, game.title, runCtx);
        await runOpenCodePrompt(session, sessionId, job.prompt, runCtx);
        await updateGameSandbox(db, job.gameId, session.sandboxId, sessionId);
      }
      await updateAgentRun(db, job.runId, { status: "building" });
      localBuild(workspace);
      await saveGameWorkspaceFromHostDir(workspace, job.gameId);
      distPath = localDistPath(workspace);
      previewUrl = `${env.apiPublicUrl.replace(/\/$/, "")}/static/releases/preview-unavailable`;
      await updateGameSandbox(db, job.gameId, session.sandboxId, null);
    } else {
      await pauseSandbox(job.gameId, game.sandboxId);
      await updateGameSandbox(db, job.gameId, null, null);

      const session = await createRunSandbox(job.gameId);
      runSandboxId = session.sandboxId;
      await extendSandboxLifetime(session);

      if (await hasGameWorkspaceArchive(job.gameId)) {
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
      if (!env.skipOpenCode) {
        if (!env.llmProviderConfigured) {
          throw new Error(
            "OPENROUTER_API_KEY or LLM_PROVIDER_API_KEY is required for OpenCode",
          );
        }
        const runCtx = openCodeRunContext(job);
        sessionId = await createOpenCodeSession(session, game.title, runCtx);
        await runOpenCodePrompt(session, sessionId, job.prompt, runCtx);
        await updateAgentRun(db, job.runId, { status: "building" });
        const build = await runBuildWithRetry(
          session,
          sessionId,
          runCtx,
        );
        if (!build.ok) {
          throw new Error(build.log.slice(-500));
        }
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

      await saveGameWorkspaceFromSandbox(session, job.gameId);

      previewUrl = null;
      distPath = await downloadDistToHost(
        session,
        `/tmp/flumen-dist-${session.sandboxId}`,
      );
    }

    const placeholderUrl = releaseArtifactUrl(env.r2PublicBase, "pending");
    const release = await createRelease(db, job.gameId, placeholderUrl);
    const artifactUrl = await uploadDistToR2(distPath, release.id);
    await updateReleaseArtifactUrl(db, release.id, artifactUrl);

    await setDraftRelease(
      db,
      job.gameId,
      release.id,
      previewUrl ?? artifactUrl,
    );

    const charged = await deductCredits(db, job.userId, CREDIT_COST);
    await updateAgentRun(db, job.runId, {
      status: "succeeded",
      creditsCharged: charged.ok ? CREDIT_COST : 0,
      finishedAt: new Date(),
    });

    await notifyGameReady({
      telegramChatId: job.telegramChatId,
      gameId: job.gameId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateAgentRun(db, job.runId, {
      status: "failed",
      error: message,
      finishedAt: new Date(),
    });
    await notifyGameReady({
      telegramChatId: job.telegramChatId,
      gameId: job.gameId,
      error: message,
    });
    throw err;
  } finally {
    if (env.e2bApiKey) {
      await pauseSandbox(job.gameId, runSandboxId);
      await updateGameSandbox(db, job.gameId, null, null);
    }
  }
}
