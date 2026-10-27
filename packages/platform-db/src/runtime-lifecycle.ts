import { and, eq, notInArray, sql } from "drizzle-orm";
import type { PlatformDb } from "./client.js";
import { runtimeNodes, runtimeServices, runtimeVersions } from "./runtime-schema.js";

export type RuntimeTransaction = Parameters<Parameters<PlatformDb["transaction"]>[0]>[0];
export async function runtimeLock(tx: RuntimeTransaction) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('flumen-runtime-placement'))`);
}
/** Must be called inside a transaction holding runtimeLock. Reserve before starting work. */
export async function reserveRuntime(tx: RuntimeTransaction, versionId: string, candidate = false) {
  const version = await tx.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, versionId) });
  if (!version?.bundleKey) return;
  if (version.desired === "running" && version.nodeId) return;
  const service = candidate ? await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, version.gameId) }) : null;
  const replacement = service?.activeVersionId && service.activeVersionId !== versionId ? await tx.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, service.activeVersionId) }) : null;
  const nodes = await tx.select().from(runtimeNodes).orderBy(runtimeNodes.id);
  for (const node of nodes) {
    if (!node.lastSeenAt || Date.now() - node.lastSeenAt.getTime() > 45_000) continue;
    const [usage] = await tx.select({ count: sql<number>`count(*)::int` }).from(runtimeVersions).where(and(eq(runtimeVersions.nodeId, node.id), eq(runtimeVersions.desired, "running")));
    const replacingOnThisNode = candidate && replacement?.desired === "running" && replacement.nodeId === node.id;
    if (usage.count >= node.capacity - (replacingOnThisNode ? 0 : 1)) continue;
    await tx.update(runtimeVersions).set({ nodeId: node.id, desired: "running", state: "starting", serving: false, error: null, wakeRequestedAt: new Date() }).where(eq(runtimeVersions.id, versionId));
    return;
  }
  throw new Error("capacity_unavailable");
}
export async function tombstoneRuntime(tx: RuntimeTransaction, gameId: string) {
  await runtimeLock(tx);
  await tx.update(runtimeServices).set({ mode: "deleted", encryptedSecrets: null, updatedAt: new Date() }).where(eq(runtimeServices.gameId, gameId));
  await tx.update(runtimeVersions).set({ desired: "deleted", serving: false, logs: "", error: null, metrics: null }).where(eq(runtimeVersions.gameId, gameId));
}

export async function activateRuntimeVersion(tx: RuntimeTransaction, gameId: string, id: string) {
  await runtimeLock(tx);
  const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
  if (service?.mode === "deleted") throw new Error("game_deleted");
  if (service?.activeVersionId === id) return; // A retried publication must retain its previous version.
  const previous = service?.activeVersionId ?? null;
  await tx.update(runtimeServices).set({ activeVersionId: id, previousVersionId: previous, updatedAt: new Date() }).where(eq(runtimeServices.gameId, gameId));
  await tx.update(runtimeVersions).set({ desired: "stopped", serving: false }).where(and(eq(runtimeVersions.gameId, gameId), notInArray(runtimeVersions.id, [id])));
  if (service?.mode === "stopped") await tx.update(runtimeVersions).set({ desired: "stopped" }).where(eq(runtimeVersions.id, id));
}
