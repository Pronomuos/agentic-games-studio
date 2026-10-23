import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { and, eq, lt, notInArray } from "drizzle-orm";
import { games, runtimeLock, reserveRuntime, runtimeServices, runtimeVersions, type PlatformDb, type RuntimeTransaction } from "@flumen/platform-db";
import type { RuntimeServerSettings } from "@flumen/shared";
import { env } from "./env.js";
import { storageClient } from "./storage.js";
import { enqueueArtifactCleanup } from "./cleanup.js";

export type ServerBundle = { path: string; sha256: string; settings: RuntimeServerSettings };
export function versionId(gameId: string, generation: number) { return `srv_${gameId}_${generation}`; }
export async function prepareRuntime(db: PlatformDb, game: { id: string; ownerId: string; publishGeneration: number; artifactUrl: string | null; artifactPrefix: string | null }, uploaded: { artifactUrl: string; artifactPrefix: string }, server?: ServerBundle) {
  const id = versionId(game.id, game.publishGeneration);
  const bundleKey = server ? `runtime/${game.id}/${id}/server.tar.gz` : null;
  if (server) {
    const storage = storageClient();
    if (!storage || !env.runtimeEnabled) throw new Error("runtime_requires_r2_and_enabled_hosting");
    await storage.send(new PutObjectCommand({ Bucket: env.uploadBucket, Key: bundleKey!, Body: createReadStream(server.path), ContentType: "application/gzip" }));
  }
  await db.transaction(async tx => {
    await runtimeLock(tx);
    const current = await tx.query.games.findFirst({ where: eq(games.id, game.id) });
    if (!current || current.publishGeneration !== game.publishGeneration) throw new Error("publication_superseded");
    await tx.insert(runtimeServices).values({ gameId: game.id, ownerId: game.ownerId }).onConflictDoNothing();
    const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, game.id) });
    if (service?.mode === "deleted") throw new Error("game_deleted");
    if (!service?.activeVersionId && game.artifactUrl && game.artifactPrefix) {
      const legacyId = `srv_${game.id}_0`;
      await tx.insert(runtimeVersions).values({ id: legacyId, gameId: game.id, generation: 0, artifactUrl: game.artifactUrl, artifactPrefix: game.artifactPrefix }).onConflictDoNothing();
      await tx.update(runtimeServices).set({ activeVersionId: legacyId }).where(eq(runtimeServices.gameId, game.id));
    }
    await tx.insert(runtimeVersions).values({ id, gameId: game.id, generation: game.publishGeneration, ...uploaded, bundleKey, bundleSha256: server?.sha256, startCommand: server?.settings.startCommand, healthPath: server?.settings.healthPath }).onConflictDoNothing();
    if (server) await reserveRuntime(tx, id, true);
  });
  if (server) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const version = await db.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, id) });
      const service = await db.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, game.id) });
      if (!version || service?.mode === "deleted") throw new Error("game_deleted");
      if (version.state === "failed") throw new Error(version.error ?? "server_start_failed");
      if (version.state === "running" && version.reportedAt && Date.now() - version.reportedAt.getTime() < 20_000) return id;
      await setTimeout(1000);
    }
    throw new Error("server_health_timeout");
  }
  return id;
}
export async function activateRuntime(tx: RuntimeTransaction, gameId: string, id: string) {
  await runtimeLock(tx);
  const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
  if (service?.mode === "deleted") throw new Error("game_deleted");
  if (service?.activeVersionId === id) return; // A retried publication must retain its previous version.
  const previous = service?.activeVersionId ?? null;
  await tx.update(runtimeServices).set({ activeVersionId: id, previousVersionId: previous, updatedAt: new Date() }).where(eq(runtimeServices.gameId, gameId));
  await tx.update(runtimeVersions).set({ desired: "stopped", serving: false }).where(and(eq(runtimeVersions.gameId, gameId), notInArray(runtimeVersions.id, [id])));
  if (service?.mode === "stopped") await tx.update(runtimeVersions).set({ desired: "stopped" }).where(eq(runtimeVersions.id, id));
}
export async function cleanupRuntimeHistory(db: PlatformDb, gameId: string) {
  const service = await db.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
  const keep = (service?.mode === "deleted" ? [] : [service?.activeVersionId, service?.previousVersionId]).filter((id): id is string => Boolean(id));
  const retained = keep.length ? await db.query.runtimeVersions.findMany({ where: eq(runtimeVersions.gameId, gameId) }) : [];
  const cutoff = Math.max(0, ...retained.filter(version => keep.includes(version.id)).map(version => version.generation));
  const obsolete = await db.query.runtimeVersions.findMany({ where: and(eq(runtimeVersions.gameId, gameId), keep.length ? notInArray(runtimeVersions.id, keep) : undefined, service?.mode === "deleted" ? undefined : lt(runtimeVersions.generation, cutoff)) });
  for (const version of obsolete) {
    await db.update(runtimeVersions).set({ desired: "deleted", serving: false }).where(eq(runtimeVersions.id, version.id));
    await enqueueArtifactCleanup(version.artifactPrefix);
    if (version.bundleKey) await enqueueArtifactCleanup(`runtime/${gameId}/${version.id}`);
  }
}
export async function injectRuntimeClient(root: string, gameId: string, id: string) {
  const base = `${env.runtimePublicUrl.replace(/\/$/, "")}/games/${gameId}/${id}`;
  const script = `(() => {
    const base = ${JSON.stringify(base)};
    let ready;
    async function connect() {
      const overlay = document.createElement('div');
      overlay.style.cssText='position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:#12141c;color:white;font:16px system-ui';
      overlay.textContent='Getting your game ready…';
      (document.body || document.documentElement).append(overlay);
      try {
        for(let attempt=0;attempt<80;attempt++) {
          const response=await fetch(base+'/__wake',{method:'POST',credentials:'omit'});
          const result=await response.json();
          if(result.updated && result.playUrl) { location.replace(result.playUrl); await new Promise(()=>{}); }
          if(!response.ok) { const messages={capacity_unavailable:'Game servers are busy. Please try again shortly.',server_stopped:'This game is temporarily offline.',runtime_disabled:'This game is not available yet.'}; throw new Error(messages[result.error] || 'The game could not start. Please try again.'); }
          if(result.ready) { overlay.remove(); return result.serverUrl; }
          await new Promise(resolve=>setTimeout(resolve,result.retryAfterMs || 1500));
        }
        throw new Error('Server startup timed out');
      } catch(error) {
        overlay.textContent=(error.message || 'Server unavailable')+'. Tap to retry.';
        overlay.onclick=()=>location.reload(); throw error;
      }
    }
    window.Flumen={get ready(){return ready}, reconnect:()=>{ready=connect();ready.catch(()=>{});return ready}};
    ready=connect(); ready.catch(()=>{});
  })();`;
  await writeFile(join(root, "flumen-runtime.js"), script);
  const index = join(root, "index.html"); let html = await readFile(index, "utf8");
  const tag = '<script src="./flumen-runtime.js"></script>';
  html = /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, match => match + tag) : html.replace(/^(<!doctype[^>]*>)?/i, match => match + tag);
  await writeFile(index, html);
}
