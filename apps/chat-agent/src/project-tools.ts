import type { Db } from "@flumen/db";
import { getGameRepository, getOwnedGameById, getProjectContext } from "@flumen/db";
import { ForgejoClient, RepositoryError } from "@flumen/repository";
import { env } from "./env.js";

interface ProjectToolRequest {
  path: string;
  args: Record<string, unknown>;
  userId: string;
}

const repositoryClient = new ForgejoClient({
  baseUrl: env.forgejoInternalUrl,
  owner: env.forgejoOwner,
  token: env.forgejoReadToken,
  username: env.forgejoReadUser,
  authorName: env.gitAuthorName,
  authorEmail: env.gitAuthorEmail,
});

export async function handleProjectTool(db: Db, request: ProjectToolRequest) {
  if (!["/tools/read-project-context", "/tools/list-project-files", "/tools/read-project-file"].includes(request.path)) {
    return null;
  }
  const gameId = request.args.game_id;
  if (typeof gameId !== "string" || !gameId.trim()) {
    return { status: 400, body: { error: "game_id required" } };
  }
  const game = await getOwnedGameById(db, gameId.trim(), request.userId);
  if (!game) return { status: 404, body: { error: "game_not_found" } };
  if (game.origin === "external") return { status: 200, body: {
    available: false, error: "external_game_requires_connected_agent", game_id: game.id,
    title: game.title, draft_url: game.draftPreviewUrl,
  } };

  if (request.path === "/tools/read-project-context") {
    const context = await getProjectContext(db, game.id);
    return {
      status: 200,
      body: context
        ? { ...context, game_id: game.id, title: game.title }
        : { available: false, game_id: game.id, title: game.title },
    };
  }

  if (env.repositoryBackend === "archive") {
    return { status: 200, body: { available: false, error: "repository_not_ready", game_id: game.id } };
  }
  const [repository, context] = await Promise.all([
    getGameRepository(db, game.id),
    getProjectContext(db, game.id),
  ]);
  const commit = context?.currentRevision ?? repository?.headCommit;
  if (!repository || repository.status !== "ready" || !commit) {
    return { status: 200, body: { available: false, error: "repository_not_ready", game_id: game.id } };
  }
  const identity = {
    owner: repository.owner,
    name: repository.repositoryName,
    defaultBranch: repository.defaultBranch,
  };
  try {
    if (request.path === "/tools/list-project-files") {
      const path = typeof request.args.path === "string" ? request.args.path : "";
      const entries = await repositoryClient.listFiles(identity, commit, path);
      return { status: 200, body: { available: true, game_id: game.id, commit, path, entries } };
    }
    const path = request.args.path;
    if (typeof path !== "string") {
      return { status: 400, body: { error: "path required" } };
    }
    const file = await repositoryClient.readFile(identity, commit, path);
    return { status: 200, body: { available: true, game_id: game.id, commit, ...file } };
  } catch (error) {
    if (error instanceof RepositoryError) {
      return { status: 200, body: { available: false, error: error.code, game_id: game.id, commit } };
    }
    throw error;
  }
}
