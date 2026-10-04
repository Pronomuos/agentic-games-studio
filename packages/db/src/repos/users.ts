import { eq, sql } from "drizzle-orm";
import { newId } from "@flumen/shared";
import type { Db } from "../client.js";
import { creditTransactions, users } from "../schema.js";

export async function getUserById(db: Db, userId: string) {
  return db.query.users.findFirst({
    where: eq(users.id, userId),
  });
}

export async function getUserByTelegramId(db: Db, telegramId: string) {
  return db.query.users.findFirst({
    where: eq(users.telegramId, telegramId),
  });
}

export async function findOrCreateUserByTelegram(
  db: Db,
  telegramId: string,
  profile: { firstName?: string; username?: string },
) {
  const existing = await db.query.users.findFirst({
    where: eq(users.telegramId, telegramId),
  });
  if (existing) {
    return existing;
  }

  const id = newId("usr");
  const [created] = await db
    .insert(users)
    .values({
      id,
      telegramId,
      firstName: profile.firstName,
      username: profile.username,
    })
    .onConflictDoNothing({ target: users.telegramId })
    .returning();
  return created ?? (await db.query.users.findFirst({ where: eq(users.telegramId, telegramId) }))!;
}

export async function deductCredits(db: Db, userId: string, amount: number) {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
  });
  if (!user || user.agentCredits < amount) {
    return { ok: false as const, balance: user?.agentCredits ?? 0 };
  }
  const [updated] = await db
    .update(users)
    .set({ agentCredits: user.agentCredits - amount })
    .where(eq(users.id, userId))
    .returning();
  return { ok: true as const, balance: updated!.agentCredits };
}

export async function addCredits(db: Db, userId: string, amount: number) {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
  });
  if (!user) return null;
  const [updated] = await db
    .update(users)
    .set({ agentCredits: user.agentCredits + amount })
    .where(eq(users.id, userId))
    .returning();
  return updated!;
}

export async function recordTelegramCreditPayment(
  db: Db,
  userId: string,
  amount: number,
  telegramPaymentChargeId: string,
) {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(creditTransactions)
      .values({
        id: newId("ctx"),
        userId,
        amount,
        reason: "telegram_stars",
        telegramPaymentChargeId,
      })
      .onConflictDoNothing({
        target: creditTransactions.telegramPaymentChargeId,
      })
      .returning({ id: creditTransactions.id });

    if (inserted.length === 0) return { applied: false as const };

    const [updated] = await tx
      .update(users)
      .set({ agentCredits: sql`${users.agentCredits} + ${amount}` })
      .where(eq(users.id, userId))
      .returning();
    return { applied: true as const, user: updated! };
  });
}
