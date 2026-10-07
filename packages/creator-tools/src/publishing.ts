import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm } from "node:fs/promises";
import { packageBuild } from "./archive.js";
import {
  apiUrl,
  createGame,
  deploymentRequestsFile,
  getCredentials,
  type GameMetadata,
  publishRequestsFile,
  readState,
  requestJson,
  saveState,
  updateGame,
  type CreatorGame,
} from "./client.js";

type DeploymentRequest = { idempotencyKey: string; deploymentId?: string };
export type DeploymentStatus = { deploymentId: string; gameId: string; status: string; releaseId: string | null; previewUrl: string | null; errorCode: string | null; errorMessage: string | null };

async function uploadBuild(gameId: string, build: Awaited<ReturnType<typeof packageBuild>>, engine?: string): Promise<DeploymentStatus> {
  const auth = await getCredentials();
  const actualEngine = engine ?? build.engine;
  const requestKey = `${apiUrl}:${gameId}:${actualEngine}:${build.sha256}`;
  const requests = await readState<Record<string, DeploymentRequest>>(deploymentRequestsFile) ?? {};
  const request = requests[requestKey] ?? { idempotencyKey: randomUUID() };
  requests[requestKey] = request;
  await saveState(deploymentRequestsFile, requests);
  const deployment = await requestJson<{ deploymentId: string; status: string; upload?: { url: string; method: string; contentType: string; direct: boolean } }>("/api/creator/deployments", {
    method: "POST",
    body: JSON.stringify({ gameId, engine: actualEngine, sha256: build.sha256, idempotencyKey: request.idempotencyKey }),
  }, auth.token);
  request.deploymentId = deployment.deploymentId;
  await saveState(deploymentRequestsFile, requests);
  if (deployment.status === "ready" || deployment.status === "failed") return deploymentStatus(deployment.deploymentId);
  if (deployment.upload) {
    const destination = new URL(deployment.upload.url, `${apiUrl}/`);
    const response = await fetch(destination, {
      method: "PUT",
      headers: { "Content-Type": "application/zip", ...(deployment.upload.direct ? {} : { Authorization: `Bearer ${auth.token}` }) },
      body: createReadStream(build.archive) as unknown as RequestInit["body"],
      duplex: "half",
    } as RequestInit);
    if (!response.ok) throw new Error(`Upload failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
  await requestJson(`/api/creator/deployments/${encodeURIComponent(deployment.deploymentId)}/complete`, { method: "POST", body: "{}" }, auth.token);
  return { deploymentId: deployment.deploymentId, status: "uploaded", gameId, releaseId: null, previewUrl: null, errorCode: null, errorMessage: null };
}

export async function deployPreview(input: { gameId: string; buildDir: string; engine?: string }) {
  const build = await packageBuild(input.buildDir);
  try { return await uploadBuild(input.gameId, build, input.engine); }
  finally { await rm(build.temp, { recursive: true, force: true }); }
}
export async function deploymentStatus(deploymentId: string) {
  return requestJson<DeploymentStatus>(`/api/creator/deployments/${encodeURIComponent(deploymentId)}`, {}, (await getCredentials()).token);
}
export async function waitForDeployment(deploymentId: string) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const result = await deploymentStatus(deploymentId);
    if (result.status === "ready" || result.status === "failed") return result;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
  }
  return deploymentStatus(deploymentId);
}
export async function publishGame(input: GameMetadata & { gameId?: string; buildDir: string; engine?: string; thumbnailPath?: string; visibility?: "public" | "unlisted" }) {
  const build = await packageBuild(input.buildDir);
  try {
    const metadataDigest = createHash("sha256").update(JSON.stringify({ title: input.title, description: input.description, category: input.category, tags: input.tags })).digest("hex");
    const requests = await readState<Record<string, { gameId: string }>>(publishRequestsFile) ?? {};
    let gameId = input.gameId ?? requests[metadataDigest]?.gameId;
    if (!gameId) {
      if (!input.title?.trim()) throw new Error("title is required when publishing a new game");
      const game = await createGame({ title: input.title, description: input.description, category: input.category, tags: input.tags, idempotencyKey: metadataDigest });
      gameId = game.id;
      requests[metadataDigest] = { gameId };
      await saveState(publishRequestsFile, requests);
    } else if (input.title || input.description !== undefined || input.category || input.tags || input.thumbnailPath) {
      await updateGame(gameId, { title: input.title, description: input.description, category: input.category, tags: input.tags, thumbnailPath: input.thumbnailPath });
    }
    const uploaded = await uploadBuild(gameId, build, input.engine);
    const ready = uploaded.status === "uploaded" ? await waitForDeployment(uploaded.deploymentId) : uploaded;
    if (ready.status !== "ready") throw new Error(`${ready.errorCode ?? "deployment_failed"}: ${ready.errorMessage ?? "Build validation failed"}`);
    const published = await requestJson<{ game: CreatorGame; publicUrl: string }>(`/api/creator/games/${encodeURIComponent(gameId)}/publish`, {
      method: "POST",
      body: JSON.stringify({ deploymentId: ready.deploymentId, visibility: input.visibility ?? "public" }),
    }, (await getCredentials()).token);
    await saveState(publishRequestsFile, requests);
    return { ...published, deploymentId: ready.deploymentId, releaseId: ready.releaseId };
  } finally {
    await rm(build.temp, { recursive: true, force: true });
  }
}
