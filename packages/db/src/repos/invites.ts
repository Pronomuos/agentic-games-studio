import { and, eq, gt, isNull } from "drizzle-orm";
import { newId } from "@flumen/shared";
import type { Db } from "../client.js";
import { gameInvites } from "../schema.js";

export async function createGameInvite(
  db: Db,
  gameId: string,
  createdByUserId: string,
  tokenHash: string,
  expiresAt: Date,
) {
  const [invite] = await db
    .insert(gameInvites)
    .values({
      id: newId("inv"),
      gameId,
      createdByUserId,
      tokenHash,
      expiresAt,
    })
    .returning();
  return invite!;
}

export async function getValidGameInvite(
  db: Db,
  gameId: string,
  tokenHash: string,
) {
  return db.query.gameInvites.findFirst({
    where: and(
      eq(gameInvites.gameId, gameId),
      eq(gameInvites.tokenHash, tokenHash),
      isNull(gameInvites.revokedAt),
      gt(gameInvites.expiresAt, new Date()),
    ),
  });
}
