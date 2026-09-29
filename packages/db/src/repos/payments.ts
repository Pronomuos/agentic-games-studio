import { and, asc, eq, inArray, lt, or, sql } from "drizzle-orm";
import {
  calculatePurchasedCredits,
  calculateRefundedCredits,
  newId,
} from "@flumen/shared";
import type { Db } from "../client.js";
import {
  creditTransactions,
  paymentOrders,
  unmatchedStarPayments,
  users,
} from "../schema.js";

export type PaymentOrder = typeof paymentOrders.$inferSelect;

export function newPaymentOrderId(): string {
  return `${newId("pay")}${newId("").slice(1)}`;
}

export async function getPaymentBalance(db: Db, userId: string) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  return user
    ? { agentCredits: user.agentCredits, creditDebt: user.creditDebt }
    : null;
}

export async function createPaymentOrder(
  db: Db,
  input: {
    userId: string;
    telegramUserId: string;
    telegramChatId: string;
    productCode: string;
    starsAmount: number;
    creditsAmount: number;
    idempotencyKey: string;
    termsVersion: string;
    expiresAt: Date;
  },
) {
  const id = newPaymentOrderId();
  const [created] = await db
    .insert(paymentOrders)
    .values({
      id,
      userId: input.userId,
      telegramUserId: input.telegramUserId,
      telegramChatId: input.telegramChatId,
      productCode: input.productCode,
      starsAmount: input.starsAmount,
      creditsAmount: input.creditsAmount,
      payloadToken: id,
      idempotencyKey: input.idempotencyKey,
      termsVersion: input.termsVersion,
      termsAcceptedAt: new Date(),
      expiresAt: input.expiresAt,
    })
    .onConflictDoNothing({
      target: [paymentOrders.userId, paymentOrders.idempotencyKey],
    })
    .returning();
  if (created) return { order: created, duplicate: false as const };
  const existing = await db.query.paymentOrders.findFirst({
    where: and(
      eq(paymentOrders.userId, input.userId),
      eq(paymentOrders.idempotencyKey, input.idempotencyKey),
    ),
  });
  if (!existing) throw new Error("payment order idempotency conflict");
  return { order: existing, duplicate: true as const };
}

export async function getPaymentOrderById(db: Db, orderId: string) {
  return db.query.paymentOrders.findFirst({ where: eq(paymentOrders.id, orderId) });
}

export async function getPaymentOrderForUser(
  db: Db,
  orderId: string,
  userId: string,
) {
  return db.query.paymentOrders.findFirst({
    where: and(eq(paymentOrders.id, orderId), eq(paymentOrders.userId, userId)),
  });
}

export async function getPaymentOrderByPayload(db: Db, payload: string) {
  return db.query.paymentOrders.findFirst({
    where: eq(paymentOrders.payloadToken, payload),
  });
}

export async function getPaymentOrderByChargeId(db: Db, chargeId: string) {
  return db.query.paymentOrders.findFirst({
    where: eq(paymentOrders.telegramPaymentChargeId, chargeId),
  });
}

export async function approvePaymentPreCheckout(db: Db, orderId: string) {
  const [approved] = await db
    .update(paymentOrders)
    .set({ status: "precheckout_approved", updatedAt: new Date(), lastError: null })
    .where(
      and(
        eq(paymentOrders.id, orderId),
        eq(paymentOrders.status, "created"),
        sql`${paymentOrders.expiresAt} > now()`,
      ),
    )
    .returning();
  if (approved) return approved;
  return getPaymentOrderById(db, orderId);
}

export async function setPaymentInvoiceMessageId(
  db: Db,
  orderId: string,
  messageId: string,
) {
  const [updated] = await db
    .update(paymentOrders)
    .set({ invoiceMessageId: messageId, updatedAt: new Date() })
    .where(eq(paymentOrders.id, orderId))
    .returning();
  return updated ?? null;
}

export async function applySuccessfulStarPayment(
  db: Db,
  input: {
    orderId: string;
    telegramPaymentChargeId: string;
    providerPaymentChargeId?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.id, input.orderId))
      .for("update");
    if (!order) return { ok: false as const, reason: "order_not_found" as const };
    if (order.status === "paid" || order.status === "refund_pending" || order.status === "refunded") {
      if (order.telegramPaymentChargeId === input.telegramPaymentChargeId) {
        const user = await tx.query.users.findFirst({ where: eq(users.id, order.userId) });
        return { ok: true as const, duplicate: true as const, order, user: user! };
      }
      return { ok: false as const, reason: "order_already_paid" as const, order };
    }
    if (!["created", "precheckout_approved"].includes(order.status)) {
      return { ok: false as const, reason: "invalid_status" as const, order };
    }

    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, order.userId))
      .for("update");
    if (!user) return { ok: false as const, reason: "user_not_found" as const, order };

    const { debtSettled, availableAdded } = calculatePurchasedCredits(
      user.creditDebt,
      order.creditsAmount,
    );
    const [paid] = await tx
      .update(paymentOrders)
      .set({
        status: "paid",
        telegramPaymentChargeId: input.telegramPaymentChargeId,
        providerPaymentChargeId: input.providerPaymentChargeId ?? null,
        paidAt: new Date(),
        updatedAt: new Date(),
        lastError: null,
      })
      .where(
        and(
          eq(paymentOrders.id, order.id),
          inArray(paymentOrders.status, ["created", "precheckout_approved"]),
        ),
      )
      .returning();
    if (!paid) return { ok: false as const, reason: "concurrent_update" as const, order };

    await tx.insert(creditTransactions).values({
      id: newId("ctx"),
      userId: order.userId,
      amount: order.creditsAmount,
      reason: "telegram_stars",
      paymentOrderId: order.id,
      operationType: "purchase",
      telegramPaymentChargeId: input.telegramPaymentChargeId,
      metadata: { debtSettled, availableAdded, productCode: order.productCode },
    });
    const [updatedUser] = await tx
      .update(users)
      .set({
        agentCredits: sql`${users.agentCredits} + ${availableAdded}`,
        creditDebt: sql`greatest(${users.creditDebt} - ${order.creditsAmount}, 0)`,
      })
      .where(eq(users.id, order.userId))
      .returning();
    return { ok: true as const, duplicate: false as const, order: paid, user: updatedUser! };
  });
}

export async function beginPaymentRefund(db: Db, orderId: string) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.id, orderId))
      .for("update");
    if (!order) return { ok: false as const, reason: "not_found" as const };
    if (order.status === "refunded" || order.status === "refund_pending") {
      return { ok: true as const, duplicate: true as const, order };
    }
    if (order.status !== "paid" || !order.telegramPaymentChargeId) {
      return { ok: false as const, reason: "not_refundable" as const, order };
    }
    const [updated] = await tx
      .update(paymentOrders)
      .set({ status: "refund_pending", updatedAt: new Date(), lastError: null })
      .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.status, "paid")))
      .returning();
    return updated
      ? { ok: true as const, duplicate: false as const, order: updated }
      : { ok: false as const, reason: "concurrent_update" as const, order };
  });
}

export async function setPaymentOrderError(db: Db, orderId: string, error: string) {
  await db
    .update(paymentOrders)
    .set({ lastError: error.slice(0, 2000), updatedAt: new Date() })
    .where(eq(paymentOrders.id, orderId));
}

export async function finalizePaymentRefund(db: Db, orderId: string) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.id, orderId))
      .for("update");
    if (!order) return { ok: false as const, reason: "not_found" as const };
    if (order.status === "refunded") {
      const user = await tx.query.users.findFirst({ where: eq(users.id, order.userId) });
      return { ok: true as const, duplicate: true as const, order, user: user! };
    }
    if (!["paid", "refund_pending"].includes(order.status)) {
      return { ok: false as const, reason: "not_refundable" as const, order };
    }
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, order.userId))
      .for("update");
    if (!user) return { ok: false as const, reason: "user_not_found" as const, order };

    const { balanceDebited, debtAdded } = calculateRefundedCredits(
      user.agentCredits,
      order.creditsAmount,
    );
    await tx.insert(creditTransactions).values({
      id: newId("ctx"),
      userId: order.userId,
      amount: -order.creditsAmount,
      reason: "telegram_stars_refund",
      paymentOrderId: order.id,
      operationType: "refund",
      telegramPaymentChargeId: null,
      metadata: { balanceDebited, debtAdded, productCode: order.productCode },
    });
    const [updatedUser] = await tx
      .update(users)
      .set({
        agentCredits: sql`greatest(${users.agentCredits} - ${order.creditsAmount}, 0)`,
        creditDebt: sql`${users.creditDebt} + ${debtAdded}`,
      })
      .where(eq(users.id, order.userId))
      .returning();
    const [refunded] = await tx
      .update(paymentOrders)
      .set({ status: "refunded", refundedAt: new Date(), updatedAt: new Date(), lastError: null })
      .where(eq(paymentOrders.id, order.id))
      .returning();
    return { ok: true as const, duplicate: false as const, order: refunded!, user: updatedUser! };
  });
}

export async function expireCreatedPaymentOrders(db: Db) {
  return db
    .update(paymentOrders)
    .set({ status: "expired", updatedAt: new Date() })
    .where(
      and(
        inArray(paymentOrders.status, ["created", "precheckout_approved"]),
        lt(paymentOrders.expiresAt, new Date()),
      ),
    )
    .returning({ id: paymentOrders.id });
}

export async function listPaymentOrdersForReconciliation(db: Db, limit = 100) {
  return db.query.paymentOrders.findMany({
    where: or(
      eq(paymentOrders.status, "precheckout_approved"),
      eq(paymentOrders.status, "refund_pending"),
    ),
    orderBy: [asc(paymentOrders.updatedAt)],
    limit,
  });
}

export async function recordUnmatchedStarPayment(
  db: Db,
  input: {
    telegramUserId: string;
    telegramChatId: string;
    telegramPaymentChargeId: string;
    providerPaymentChargeId?: string | null;
    currency: string;
    totalAmount: number;
    invoicePayload: string;
  },
) {
  const [created] = await db
    .insert(unmatchedStarPayments)
    .values({ id: newId("ump"), ...input })
    .onConflictDoNothing({ target: unmatchedStarPayments.telegramPaymentChargeId })
    .returning();
  if (created) return { payment: created, duplicate: false as const };
  const existing = await db.query.unmatchedStarPayments.findFirst({
    where: eq(
      unmatchedStarPayments.telegramPaymentChargeId,
      input.telegramPaymentChargeId,
    ),
  });
  return { payment: existing!, duplicate: true as const };
}

export async function listUnmatchedPaymentsForRefund(db: Db, limit = 100) {
  return db.query.unmatchedStarPayments.findMany({
    where: inArray(unmatchedStarPayments.status, ["refund_pending", "refund_failed"]),
    orderBy: [asc(unmatchedStarPayments.updatedAt)],
    limit,
  });
}

export async function markUnmatchedPaymentRefunded(db: Db, chargeId: string) {
  await db
    .update(unmatchedStarPayments)
    .set({ status: "refunded", refundedAt: new Date(), updatedAt: new Date(), lastError: null })
    .where(eq(unmatchedStarPayments.telegramPaymentChargeId, chargeId));
}

export async function markUnmatchedPaymentRefundFailed(
  db: Db,
  chargeId: string,
  error: string,
) {
  await db
    .update(unmatchedStarPayments)
    .set({ status: "refund_failed", updatedAt: new Date(), lastError: error.slice(0, 2000) })
    .where(eq(unmatchedStarPayments.telegramPaymentChargeId, chargeId));
}
