import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "@flumen/db";
import {
  backfillRepositoryRevision,
  getGameRepository,
  provisionGameRepository,
  updateAgentRun,
  updateGameRepository,
} from "@flumen/db";
import { ForgejoClient, GitWorkspace, type RepositoryIdentity } from "@flumen/repository";
import type { GameEngine } from "@flumen/shared";
import { env } from "./env.js";
import { restoreGameWorkspaceToHostDir } from "./storage/workspace.js";

export interface PreparedRepositoryRun {
  checkout: string;
  repository: RepositoryIdentity;
  baseCommit: string;
  recoveredCommit: string | null;
}

function config() {
  return {
    baseUrl: env.forgejoInternalUrl,
    owner: env.forgejoOwner,
    token: env.forgejoWriteToken,
    username: env.forgejoWriteUser,
    authorName: env.gitAuthorName,
    authorEmail: env.gitAuthorEmail,
    readerUsername: env.forgejoReadUser,
  };
}

const repositoryIgnoreRules = [
  "node_modules/",
  "dist/",
  ".opencode/",
  ".turbo/",
  ".env*",
  "credentials.*",
  "secrets.*",
];

function ensureRepositoryIgnore(root: string) {
  const path = join(root, ".gitignore");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  const missing = repositoryIgnoreRules.filter((rule) => !current.split(/\r?\n/).includes(rule));
  if (missing.length) {
    writeFileSync(path, `${current.replace(/\s*$/, "")}\n${missing.join("\n")}\n`.replace(/^\n/, ""));
  }
}

export function repositoryEnabled() {
  return env.repositoryBackend === "dual" || env.repositoryBackend === "forgejo";
}

export function legacyArchiveEnabled() {
  return env.repositoryBackend === "archive" || env.repositoryBackend === "dual";
}

async function ensureGameRepository(
  db: Db,
  input: { gameId: string; engine: GameEngine },
) {
  const client = new ForgejoClient(config());
  const git = new GitWorkspace(config());
  const repository = client.identity(input.gameId);
  const existing = await getGameRepository(db, input.gameId);
  if (!existing) {
    await provisionGameRepository(db, {
      gameId: input.gameId,
      owner: repository.owner,
      repositoryName: repository.name,
    });
  }

  try {
    await client.ensureRepository(input.gameId);
    let head = await client.getBranchHead(repository);
    if (!head) {
      const source = join(env.repoCacheRoot, "provision", input.gameId);
      rmSync(source, { recursive: true, force: true });
      mkdirSync(source, { recursive: true });
      const restored = await restoreGameWorkspaceToHostDir(input.gameId, source);
      if (!restored) cpSync(join(env.templatesRoot, input.engine), source, { recursive: true });
      for (const ignored of ["node_modules", "dist", ".git", ".opencode", ".turbo", ".env"]) {
        rmSync(join(source, ignored), { recursive: true, force: true });
      }
      ensureRepositoryIgnore(source);
      head = await git.initialize(repository, source);
      rmSync(source, { recursive: true, force: true });
    }
    await updateGameRepository(db, input.gameId, {
      status: "ready",
      headCommit: head,
      lastError: null,
    });
    await backfillRepositoryRevision(db, input.gameId, head);
    return repository;
  } catch (error) {
    await updateGameRepository(db, input.gameId, {
      status: "error",
      lastError: error instanceof Error ? error.message.slice(0, 2000) : String(error),
    });
    throw error;
  }
}

export async function prepareRepositoryRun(
  db: Db,
  input: {
    gameId: string;
    engine: GameEngine;
    runId: string;
    baseCommit?: string | null;
    resultCommit?: string | null;
  },
): Promise<PreparedRepositoryRun | null> {
  if (!repositoryEnabled()) return null;
  const repository = await ensureGameRepository(db, input);
  const checkout = join(env.repoCacheRoot, "runs", input.runId);
  const workspace = new GitWorkspace(config());
  let clonedCommit = "";
  let recoveredCommit: string | null;
  try {
    const cloned = await workspace.clone(repository, checkout);
    clonedCommit = cloned.commit;
    ensureRepositoryIgnore(checkout);
    recoveredCommit = input.resultCommit ?? (await workspace.findRunCommit(checkout, input.runId));
  } catch (error) {
    await updateGameRepository(db, input.gameId, {
      status: "error",
      lastError: error instanceof Error ? error.message.slice(0, 2000) : String(error),
    });
    throw error;
  }
  const baseCommit = input.baseCommit ?? clonedCommit;
  await updateAgentRun(db, input.runId, {
    baseCommit,
    ...(recoveredCommit ? { resultCommit: recoveredCommit } : {}),
  });
  if (recoveredCommit) {
    await updateGameRepository(db, input.gameId, {
      status: "ready",
      headCommit: recoveredCommit,
      lastError: null,
    });
  }
  return { checkout, repository, baseCommit, recoveredCommit };
}

export async function commitRepositoryRun(
  db: Db,
  input: PreparedRepositoryRun & { gameId: string; runId: string; targetCommit?: string | null },
) {
  if (input.recoveredCommit) return input.recoveredCommit;
  const workspace = new GitWorkspace(config());
  let resultCommit: string;
  try {
    resultCommit = input.targetCommit
      ? await workspace.restoreAndPush(input.checkout, {
          baseCommit: input.baseCommit,
          targetCommit: input.targetCommit,
          runId: input.runId,
        })
      : await workspace.commitAndPush(input.checkout, {
          baseCommit: input.baseCommit,
          runId: input.runId,
        });
  } catch (error) {
    await updateGameRepository(db, input.gameId, {
      status: "error",
      lastError: error instanceof Error ? error.message.slice(0, 2000) : String(error),
    });
    throw error;
  }
  await updateAgentRun(db, input.runId, { resultCommit });
  await updateGameRepository(db, input.gameId, {
    status: "ready",
    headCommit: resultCommit,
    lastError: null,
  });
  return resultCommit;
}

export function cleanupRepositoryRun(run: PreparedRepositoryRun | null) {
  if (run) rmSync(run.checkout, { recursive: true, force: true });
}
