import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { hashInviteToken, newGameId, newId, type GameEngine } from "@flumen/shared";
import type { Db } from "../client.js";
import {
  creatorDeployments,
  creatorDevices,
  creatorPairings,
  conversationMessages,
  conversations,
  gameDraftSnapshots,
  gameReleases,
  games,
  telegramOutbox,
} from "../schema.js";

const digest = hashInviteToken;
const newToken = () => `${newId("key")}${newId("key")}`;

export async function createExternalGame(db: Db, userId: string, title: string, key: string) {
  const creationKey = `creator:${userId}:${key}`;
  const [created] = await db.insert(games).values({
    id: newGameId(), ownerId: userId, title, engine: "html5", origin: "external", creationKey,
  }).onConflictDoNothing({ target: games.creationKey }).returning();
  return created ?? db.query.games.findFirst({ where: eq(games.creationKey, creationKey) });
}

export async function listExternalGames(db: Db, userId: string) {
  return db.query.games.findMany({
    where: and(eq(games.ownerId, userId), eq(games.origin, "external")),
    orderBy: [desc(games.updatedAt)],
    limit: 100,
  });
}

export async function createCreatorPairing(db: Db, userId: string) {
  const code = newId("code").slice(5).toUpperCase();
  const id = newId("pair");
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  await db.insert(creatorPairings).values({ id, userId, codeHash: digest(code), expiresAt });
  return { id, code, expiresAt };
}

export async function getCreatorPairing(db: Db, id: string, userId: string) {
  const pairing = await db.query.creatorPairings.findFirst({
    where: and(eq(creatorPairings.id, id), eq(creatorPairings.userId, userId)),
  });
  if (!pairing) return null;
  return {
    id: pairing.id,
    status: pairing.expiresAt <= new Date() && pairing.status !== "consumed" ? "expired" : pairing.status,
    deviceName: pairing.deviceName,
    expiresAt: pairing.expiresAt,
  };
}

export async function claimCreatorPairing(db: Db, code: string, deviceName: string) {
  const claimToken = newToken();
  const [claimed] = await db.update(creatorPairings).set({
    status: "claimed", claimTokenHash: digest(claimToken), deviceName,
  }).where(and(
    eq(creatorPairings.codeHash, digest(code.trim().toUpperCase())),
    eq(creatorPairings.status, "pending"),
    gt(creatorPairings.expiresAt, new Date()),
  )).returning();
  if (!claimed) return null;
  return { id: claimed.id, claimToken };
}

export async function approveCreatorPairing(db: Db, id: string, userId: string) {
  const [approved] = await db.update(creatorPairings).set({ status: "approved" }).where(and(
    eq(creatorPairings.id, id), eq(creatorPairings.userId, userId),
    eq(creatorPairings.status, "claimed"),
    gt(creatorPairings.expiresAt, new Date()),
  )).returning();
  return Boolean(approved && approved.expiresAt > new Date());
}

export async function pollCreatorClaim(db: Db, id: string, claimToken: string) {
  return db.transaction(async (tx) => {
    const pairing = await tx.query.creatorPairings.findFirst({
      where: and(eq(creatorPairings.id, id), eq(creatorPairings.claimTokenHash, digest(claimToken))),
    });
    if (!pairing || (pairing.expiresAt <= new Date() && pairing.status !== "consumed")) {
      return { status: "expired" as const };
    }
    if (pairing.status === "consumed") {
      const device = await tx.query.creatorDevices.findFirst({
        where: eq(creatorDevices.tokenHash, digest(claimToken)),
      });
      return device && !device.revokedAt
        ? { status: "approved" as const, token: claimToken, deviceId: device.id }
        : { status: "expired" as const };
    }
    if (pairing.status !== "approved") return { status: pairing.status };
    const [consumed] = await tx.update(creatorPairings).set({ status: "consumed" }).where(and(
      eq(creatorPairings.id, id), eq(creatorPairings.status, "approved"),
    )).returning();
    if (!consumed) {
      const device = await tx.query.creatorDevices.findFirst({ where: eq(creatorDevices.tokenHash, digest(claimToken)) });
      return device ? { status: "approved" as const, token: claimToken, deviceId: device.id } : { status: "pending" as const };
    }
    const [device] = await tx.insert(creatorDevices).values({
      id: newId("device"), userId: pairing.userId,
      name: pairing.deviceName ?? "Agent", tokenHash: digest(claimToken),
    }).returning();
    return { status: "approved" as const, token: claimToken, deviceId: device!.id };
  });
}

export async function getCreatorDeviceByToken(db: Db, token: string) {
  if (!token || token.length > 256) return null;
  return db.query.creatorDevices.findFirst({
    where: and(eq(creatorDevices.tokenHash, digest(token)), isNull(creatorDevices.revokedAt)),
  });
}

export async function listCreatorDevices(db: Db, userId: string) {
  return db.query.creatorDevices.findMany({
    where: eq(creatorDevices.userId, userId), orderBy: [desc(creatorDevices.createdAt)],
  });
}

export async function revokeCreatorDevice(db: Db, id: string, userId: string) {
  const [device] = await db.update(creatorDevices).set({ revokedAt: new Date() }).where(and(
    eq(creatorDevices.id, id), eq(creatorDevices.userId, userId),
  )).returning();
  return Boolean(device);
}

export async function createCreatorDeployment(db: Db, input: {
  gameId: string; userId: string; deviceId: string; engine: GameEngine;
  sha256: string; idempotencyKey: string;
}) {
  return db.transaction(async (tx) => {
    // Serialize deployments for one game before checking for an active upload.
    await tx.execute(sql`SELECT id FROM games WHERE id = ${input.gameId} FOR UPDATE`);
    const game = await tx.query.games.findFirst({ where: and(
      eq(games.id, input.gameId), eq(games.ownerId, input.userId), eq(games.origin, "external"),
    ) });
    if (!game) return null;
    const previous = await tx.query.creatorDeployments.findFirst({ where: and(
      eq(creatorDeployments.gameId, input.gameId),
      eq(creatorDeployments.idempotencyKey, input.idempotencyKey),
    ) });
    if (previous) {
      if (previous.sha256 !== input.sha256 || previous.engine !== input.engine) throw new Error("idempotency_conflict");
      return previous;
    }
    const active = await tx.query.creatorDeployments.findFirst({ where: and(
      eq(creatorDeployments.gameId, input.gameId),
      inArray(creatorDeployments.status, ["created", "uploaded", "validating"]),
    ) });
    if (active) throw new Error("deployment_in_progress");
    const id = newId("dep");
    const [created] = await tx.insert(creatorDeployments).values({
      id, gameId: input.gameId, deviceId: input.deviceId, engine: input.engine,
      sha256: input.sha256, idempotencyKey: input.idempotencyKey,
      archiveKey: `creator-uploads/${id}.zip`,
    }).onConflictDoNothing({ target: [creatorDeployments.gameId, creatorDeployments.idempotencyKey] }).returning();
    const deployment = created ?? await tx.query.creatorDeployments.findFirst({ where: and(
      eq(creatorDeployments.gameId, input.gameId), eq(creatorDeployments.idempotencyKey, input.idempotencyKey),
    ) });
    if (!deployment || deployment.sha256 !== input.sha256) throw new Error("idempotency_conflict");
    return deployment;
  });
}

export async function getCreatorDeployment(db: Db, id: string) {
  return db.query.creatorDeployments.findFirst({ where: eq(creatorDeployments.id, id) });
}

export async function getLatestCreatorDeploymentForGame(db: Db, gameId: string) {
  return db.query.creatorDeployments.findFirst({
    where: eq(creatorDeployments.gameId, gameId),
    orderBy: [desc(creatorDeployments.createdAt)],
  });
}

export async function markCreatorDeploymentUploaded(db: Db, id: string) {
  const [row] = await db.update(creatorDeployments).set({ status: "uploaded", updatedAt: new Date() })
    .where(and(eq(creatorDeployments.id, id), eq(creatorDeployments.status, "created"))).returning();
  return row ?? getCreatorDeployment(db, id);
}

export async function markCreatorDeploymentValidating(db: Db, id: string) {
  const [row] = await db.update(creatorDeployments).set({ status: "validating", updatedAt: new Date() })
    .where(and(eq(creatorDeployments.id, id), or(
      eq(creatorDeployments.status, "uploaded"),
      and(eq(creatorDeployments.status, "validating"), lt(creatorDeployments.updatedAt, new Date(Date.now() - 60 * 60_000))),
    ))).returning();
  return row;
}

export async function markCreatorDeploymentFailed(db: Db, id: string, code: string, message: string) {
  await db.update(creatorDeployments).set({
    status: "failed", errorCode: code, errorMessage: message.slice(0, 1000), updatedAt: new Date(),
  }).where(and(eq(creatorDeployments.id, id), eq(creatorDeployments.status, "validating")));
}

export async function finishCreatorDeployment(db: Db, id: string, artifactUrl: string) {
  return db.transaction(async (tx) => {
    const deployment = await tx.query.creatorDeployments.findFirst({ where: eq(creatorDeployments.id, id) });
    if (!deployment) throw new Error("deployment_not_found");
    if (deployment.status === "ready") return deployment;
    if (deployment.status !== "validating") throw new Error("deployment_not_validating");
    const releaseId = `rel_ext_${id.slice(4)}`;
    await tx.insert(gameReleases).values({
      id: releaseId, gameId: deployment.gameId, artifactUrl,
    }).onConflictDoNothing();
    await tx.update(games).set({
      draftReleaseId: releaseId, draftPreviewUrl: artifactUrl,
      engine: deployment.engine, updatedAt: new Date(),
    }).where(eq(games.id, deployment.gameId));
    await tx.insert(gameDraftSnapshots).values({
      id: newId("snap"), gameId: deployment.gameId, releaseId,
    }).onConflictDoNothing();
    const [ready] = await tx.update(creatorDeployments).set({
      status: "ready", releaseId, updatedAt: new Date(), errorCode: null, errorMessage: null,
    }).where(eq(creatorDeployments.id, id)).returning();
    const game = await tx.query.games.findFirst({ where: eq(games.id, deployment.gameId) });
    const conversation = game && await tx.query.conversations.findFirst({ where: and(
      eq(conversations.userId, game.ownerId), eq(conversations.status, "active"),
    ) });
    if (conversation) {
      const messageId = newId("msg");
      const text = `Черновик «${game!.title}» готов. Открой Flumen Mini App, проверь игру и нажми «Опубликовать».`;
      await tx.insert(conversationMessages).values({
        id: messageId, conversationId: conversation.id, direction: "outbound",
        text, deliveryStatus: "pending",
      });
      const [outbox] = await tx.insert(telegramOutbox).values({
        id: newId("out"), conversationId: conversation.id,
        conversationMessageId: messageId, method: "sendMessage",
        payload: {
          chat_id: Number(conversation.telegramChatId),
          text,
        },
        dedupeKey: `creator:${deployment.id}:ready`,
      }).onConflictDoNothing({ target: telegramOutbox.dedupeKey }).returning();
      if (!outbox) await tx.delete(conversationMessages).where(eq(conversationMessages.id, messageId));
    }
    return ready!;
  });
}

export async function listRetryableCreatorDeployments(db: Db) {
  return db.query.creatorDeployments.findMany({
    where: or(
      eq(creatorDeployments.status, "uploaded"),
      and(eq(creatorDeployments.status, "validating"), lt(creatorDeployments.updatedAt, new Date(Date.now() - 60 * 60_000))),
    ),
    orderBy: [creatorDeployments.createdAt], limit: 100,
  });
}
