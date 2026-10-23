import { setTimeout } from "node:timers/promises";
import { and, eq, sql } from "drizzle-orm";
import { games, runtimeServices, runtimeVersions, runtimeLock, reserveRuntime, type PlatformDb } from "@flumen/platform-db";

export async function rollbackRuntime(db: PlatformDb, gameId: string) {
  const selection = await db.transaction(async tx => {
    await runtimeLock(tx);
    const game = await tx.query.games.findFirst({ where: eq(games.id, gameId) });
    const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
    if (!game || !service?.activeVersionId || service.mode === "deleted") throw new Error("server_not_found");
    if (["uploading", "building", "validating"].includes(game.publishStatus)) throw new Error("publication_in_progress");
    if (!service.previousVersionId) throw new Error("previous_version_missing");
    const version = await tx.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, service.previousVersionId) });
    if (!version) throw new Error("previous_version_missing");
    if (version.bundleKey) {
      await tx.update(runtimeVersions).set({ desired: "stopped", state: "starting", serving: false, reportedAt: null, restartNonce: sql`${runtimeVersions.restartNonce} + 1` }).where(eq(runtimeVersions.id, version.id));
      await reserveRuntime(tx, version.id, true);
    }
    return { version, activeId: service.activeVersionId, generation: game.publishGeneration };
  });
  try {
    if (selection.version.bundleKey) {
      let ready = false;
      for (let attempt = 0; attempt < 120; attempt++) {
        const version = await db.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, selection.version.id) });
        if (!version || version.state === "failed") throw new Error("previous_version_start_failed");
        if (version.state === "running" && version.reportedAt && Date.now() - version.reportedAt.getTime() < 20_000) { ready = true; break; }
        await setTimeout(1000);
      }
      if (!ready) throw new Error("server_health_timeout");
    }
    await db.transaction(async tx => {
      await runtimeLock(tx);
      const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
      const game = await tx.query.games.findFirst({ where: eq(games.id, gameId) });
      if (!game || game.publishGeneration !== selection.generation || service?.activeVersionId !== selection.activeId || service.mode === "deleted") throw new Error("publication_superseded");
      await tx.update(runtimeVersions).set({ desired: "stopped", serving: false }).where(eq(runtimeVersions.id, selection.activeId));
      await tx.update(runtimeServices).set({ activeVersionId: selection.version.id, previousVersionId: selection.activeId, mode: "auto", updatedAt: new Date() }).where(eq(runtimeServices.gameId, gameId));
      await tx.update(games).set({ artifactUrl: selection.version.artifactUrl, artifactPrefix: selection.version.artifactPrefix, publishRequestKey: null, updatedAt: new Date() }).where(eq(games.id, gameId));
    });
  } catch (error) {
    await db.transaction(async tx => {
      await runtimeLock(tx);
      const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
      if (service?.activeVersionId !== selection.version.id) await tx.update(runtimeVersions).set({ desired: "stopped", serving: false }).where(and(eq(runtimeVersions.id, selection.version.id), eq(runtimeVersions.desired, "running")));
    });
    throw error;
  }
}
