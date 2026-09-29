import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { newId } from "@flumen/shared";
import type { Db } from "../../client.js";
import {
  agentInbox,
  agentInstances,
  agentRuns,
  projectContext,
} from "../../schema.js";

export async function getOrCreateAgentInstance(
  db: Db,
  input:
    | { kind: "chat"; conversationId: string }
    | { kind: "builder"; gameId: string },
) {
  const where =
    input.kind === "chat"
      ? and(
          eq(agentInstances.kind, "chat"),
          eq(agentInstances.conversationId, input.conversationId),
        )
      : and(
          eq(agentInstances.kind, "builder"),
          eq(agentInstances.gameId, input.gameId),
        );
  const existing = await db.query.agentInstances.findFirst({ where });
  if (existing) return existing;

  const [created] = await db
    .insert(agentInstances)
    .values({
      id: newId("agt"),
      kind: input.kind,
      conversationId: input.kind === "chat" ? input.conversationId : null,
      gameId: input.kind === "builder" ? input.gameId : null,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  return (await db.query.agentInstances.findFirst({ where }))!;
}

export async function claimAgentRun(
  db: Db,
  input: { runId: string; agentInstanceId: string; workerId: string; leaseMs: number },
) {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + input.leaseMs);
  return db.transaction(async (tx) => {
    const [agent] = await tx
      .update(agentInstances)
      .set({
        status: "running",
        leaseOwner: input.workerId,
        leaseUntil,
        updatedAt: now,
      })
      .where(
        and(
          eq(agentInstances.id, input.agentInstanceId),
          or(
            inArray(agentInstances.status, ["idle", "waiting", "failed"]),
            and(eq(agentInstances.status, "running"), lt(agentInstances.leaseUntil, now)),
          ),
        ),
      )
      .returning();
    if (!agent) return null;

    await tx
      .update(agentInbox)
      .set({ status: "pending", admittedAt: null })
      .where(
        and(
          eq(agentInbox.recipientAgentId, input.agentInstanceId),
          eq(agentInbox.status, "admitted"),
        ),
      );

    const [run] = await tx
      .update(agentRuns)
      .set({
        status: "running",
        attempt: sql`${agentRuns.attempt} + 1`,
        leaseOwner: input.workerId,
        leaseUntil,
        error: null,
        finishedAt: null,
      })
      .where(
        and(
          eq(agentRuns.id, input.runId),
          inArray(agentRuns.status, ["queued", "waiting", "failed"]),
        ),
      )
      .returning();
    if (!run) {
      await tx
        .update(agentInstances)
        .set({ status: "idle", leaseOwner: null, leaseUntil: null })
        .where(eq(agentInstances.id, input.agentInstanceId));
      return null;
    }
    return { agent, run };
  });
}

export async function finishAgentRun(
  db: Db,
  input: {
    runId: string;
    agentInstanceId: string;
    status: "succeeded" | "failed" | "waiting";
    error?: string | null;
  },
) {
  const agentStatus =
    input.status === "failed" ? "failed" : input.status === "waiting" ? "waiting" : "idle";
  await db.transaction(async (tx) => {
    await tx
      .update(agentRuns)
      .set({
        status: input.status,
        error: input.error ?? null,
        leaseOwner: null,
        leaseUntil: null,
        finishedAt: input.status === "waiting" ? null : new Date(),
      })
      .where(eq(agentRuns.id, input.runId));
    await tx
      .update(agentInstances)
      .set({
        status: agentStatus,
        leaseOwner: null,
        leaseUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(agentInstances.id, input.agentInstanceId));
  });
}

export async function updateAgentSession(
  db: Db,
  agentInstanceId: string,
  patch: { openCodeSessionId?: string | null; sessionExportRef?: string | null },
) {
  const [updated] = await db
    .update(agentInstances)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(agentInstances.id, agentInstanceId))
    .returning();
  return updated!;
}

export async function getAgentInstanceById(db: Db, id: string) {
  return db.query.agentInstances.findFirst({ where: eq(agentInstances.id, id) });
}

export async function getAgentInstanceBySession(db: Db, sessionId: string) {
  return db.query.agentInstances.findFirst({
    where: eq(agentInstances.openCodeSessionId, sessionId),
  });
}

// Recovery and reconciliation

export async function listRecoverableRuns(db: Db) {
  return db.query.agentRuns.findMany({
    where: or(
      eq(agentRuns.status, "queued"),
      and(eq(agentRuns.status, "failed"), lt(agentRuns.attempt, 100)),
      and(
        inArray(agentRuns.status, ["running", "building"]),
        or(isNull(agentRuns.leaseUntil), lt(agentRuns.leaseUntil, new Date())),
      ),
    ),
    orderBy: [asc(agentRuns.createdAt)],
    limit: 100,
  });
}

export async function requeueStaleRun(db: Db, runId: string) {
  return db.transaction(async (tx) => {
    const run = await tx.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
    if (!run) return null;
    if (run.status === "running" || run.status === "building") {
      if (run.leaseUntil && run.leaseUntil > new Date()) return null;
      await tx
        .update(agentRuns)
        .set({ status: "queued", leaseOwner: null, leaseUntil: null })
        .where(eq(agentRuns.id, runId));
      if (run.agentInstanceId) {
        const [releasedAgent] = await tx
          .update(agentInstances)
          .set({ status: "idle", leaseOwner: null, leaseUntil: null, updatedAt: new Date() })
          .where(
            and(
              eq(agentInstances.id, run.agentInstanceId),
              run.leaseOwner
                ? eq(agentInstances.leaseOwner, run.leaseOwner)
                : isNull(agentInstances.leaseOwner),
            ),
          )
          .returning({ id: agentInstances.id });
        if (releasedAgent) {
          await tx
            .update(agentInbox)
            .set({ status: "pending", admittedAt: null })
            .where(
              and(
                eq(agentInbox.recipientAgentId, run.agentInstanceId),
                eq(agentInbox.status, "admitted"),
              ),
            );
        }
      }
    }
    if (run.status === "failed" && run.attempt < 100) {
      await tx
        .update(agentRuns)
        .set({ status: "queued", leaseOwner: null, leaseUntil: null })
        .where(eq(agentRuns.id, runId));
      if (run.agentInstanceId) {
        await tx
          .update(agentInstances)
          .set({ status: "idle", leaseOwner: null, leaseUntil: null, updatedAt: new Date() })
          .where(
            and(
              eq(agentInstances.id, run.agentInstanceId),
              eq(agentInstances.status, "failed"),
            ),
          );
      }
    }
    return { ...run, status: "queued" as const };
  });
}

// Compact project state

export async function getProjectContext(db: Db, gameId: string) {
  return db.query.projectContext.findFirst({ where: eq(projectContext.gameId, gameId) });
}

export async function upsertProjectContext(
  db: Db,
  gameId: string,
  patch: {
    summary?: string;
    mechanics?: unknown;
    latestChanges?: unknown;
    knownIssues?: unknown;
    currentRevision?: string | null;
    currentReleaseId?: string | null;
    previewUrl?: string | null;
  },
) {
  const values = {
    gameId,
    summary: patch.summary ?? "",
    mechanics: patch.mechanics ?? [],
    latestChanges: patch.latestChanges ?? [],
    knownIssues: patch.knownIssues ?? [],
    currentRevision: patch.currentRevision ?? null,
    currentReleaseId: patch.currentReleaseId ?? null,
    previewUrl: patch.previewUrl ?? null,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(projectContext)
    .values(values)
    .onConflictDoUpdate({
      target: projectContext.gameId,
      set: {
        ...patch,
        contextVersion: sql`${projectContext.contextVersion} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning();
  return row!;
}
