import type { Db } from "@flumen/db";
import {
  applySuccessfulStarPayment,
  approvePaymentPreCheckout,
  createPaymentOrder,
  enqueueTelegramOutboxToChat,
  finalizePaymentRefund,
  getPaymentOrderByChargeId,
  getPaymentOrderByPayload,
  markUnmatchedPaymentRefundFailed,
  markUnmatchedPaymentRefunded,
  recordUnmatchedStarPayment,
  setPaymentOrderError,
  type PaymentOrder,
} from "@flumen/db";
import {
  isStarProductCode,
  STAR_PRODUCTS,
  validateOrderPayment,
  type PaymentValidationError,
} from "@flumen/shared";
import { env } from "../env.js";
import { telegramApi } from "../telegram/client.js";

export {
  isStarProductCode,
  publicStarCatalog,
  STAR_PRODUCTS,
} from "@flumen/shared";

export function invoiceFields(order: PaymentOrder) {
  return {
    title: `${order.creditsAmount} Agent Credits`,
    description: `${order.creditsAmount} credits for creating and editing games`,
    payload: order.payloadToken,
    provider_token: "",
    currency: "XTR",
    prices: [{ label: `${order.creditsAmount} credits`, amount: order.starsAmount }],
  };
}

export async function createStarOrder(
  db: Db,
  input: {
    userId: string;
    telegramUserId: string;
    telegramChatId: string;
    productCode: string;
    idempotencyKey: string;
    acceptedTermsVersion: string;
  },
) {
  if (!env.paymentsEnabled) throw new PaymentError("payments_disabled", 503);
  if (!isStarProductCode(input.productCode)) {
    throw new PaymentError("unknown_product", 400);
  }
  if (input.acceptedTermsVersion !== env.paymentsTermsVersion) {
    throw new PaymentError("terms_not_accepted", 400);
  }
  const key = input.idempotencyKey.trim();
  if (!key || key.length > 200) throw new PaymentError("invalid_idempotency_key", 400);
  const product = STAR_PRODUCTS[input.productCode];
  return createPaymentOrder(db, {
    userId: input.userId,
    telegramUserId: input.telegramUserId,
    telegramChatId: input.telegramChatId,
    productCode: product.code,
    starsAmount: product.stars,
    creditsAmount: product.credits,
    idempotencyKey: key,
    termsVersion: env.paymentsTermsVersion,
    expiresAt: new Date(Date.now() + env.paymentOrderTtlMinutes * 60_000),
  });
}

export async function createInvoiceLink(order: PaymentOrder): Promise<string> {
  const result = await telegramApi<{ ok: boolean; result?: string; description?: string }>(
    "createInvoiceLink",
    invoiceFields(order),
  );
  if (!result.ok || !result.result) {
    throw new Error(result.description ?? "Telegram did not create an invoice link");
  }
  return result.result;
}

export async function handleStarPreCheckout(
  db: Db,
  input: {
    payload: string;
    telegramUserId: string;
    currency: string;
    totalAmount: number;
  },
) {
  if (!env.paymentsEnabled) {
    return { ok: false as const, error: "Платежи временно недоступны." };
  }
  const order = await getPaymentOrderByPayload(db, input.payload);
  const validation = validateOrderPayment(order, input);
  if (!validation.ok) {
    return { ok: false as const, error: paymentValidationMessage(validation.code) };
  }
  const approved = await approvePaymentPreCheckout(db, order!.id);
  return approved?.status === "precheckout_approved"
    ? { ok: true as const }
    : { ok: false as const, error: "Не удалось подтвердить заказ." };
}

export interface SuccessfulStarPaymentInput {
  telegramUserId: string;
  telegramChatId: string;
  telegramPaymentChargeId: string;
  providerPaymentChargeId?: string | null;
  currency: string;
  totalAmount: number;
  invoicePayload: string;
  occurredAt?: Date;
}

export async function handleSuccessfulStarPayment(
  db: Db,
  input: SuccessfulStarPaymentInput,
) {
  const chargedOrder = await getPaymentOrderByChargeId(
    db,
    input.telegramPaymentChargeId,
  );
  if (chargedOrder) {
    return { ok: true as const, order: chargedOrder, duplicate: true as const };
  }
  const order = await getPaymentOrderByPayload(db, input.invoicePayload);
  if (
    order &&
    ["paid", "refund_pending", "refunded"].includes(order.status) &&
    order.telegramPaymentChargeId === input.telegramPaymentChargeId
  ) {
    return { ok: true as const, order, duplicate: true as const };
  }
  const validation = validateOrderPayment(order, input);
  if (!validation.ok) return refundUnmatchedPayment(db, input);
  const applied = await applySuccessfulStarPayment(db, {
    orderId: order!.id,
    telegramPaymentChargeId: input.telegramPaymentChargeId,
    providerPaymentChargeId: input.providerPaymentChargeId,
  });
  if (!applied.ok) return refundUnmatchedPayment(db, input);
  await enqueueTelegramOutboxToChat(db, {
    telegramChatId: order!.telegramChatId,
    payload: {
      chat_id: Number(order!.telegramChatId),
      text: `Оплата получена: +${order!.creditsAmount} кредитов.\nБаланс: ${applied.user.agentCredits} кредитов${applied.user.creditDebt > 0 ? `, долг: ${applied.user.creditDebt}` : ""}.`,
    },
    dedupeKey: `payment:${order!.id}:receipt`,
  });
  return { ok: true as const, order: applied.order, duplicate: applied.duplicate };
}

export async function handleRefundedStarPayment(
  db: Db,
  telegramPaymentChargeId: string,
) {
  const order = await getPaymentOrderByChargeId(db, telegramPaymentChargeId);
  if (!order) return { ok: false as const, reason: "unknown_charge" as const };
  return finalizeRefundAndNotify(db, order);
}

async function finalizeRefundAndNotify(db: Db, order: PaymentOrder) {
  const result = await finalizePaymentRefund(db, order.id);
  if (result.ok) {
    await enqueueTelegramOutboxToChat(db, {
      telegramChatId: order.telegramChatId,
      payload: {
        chat_id: Number(order.telegramChatId),
        text: `Возврат выполнен. Баланс: ${result.user.agentCredits} кредитов${result.user.creditDebt > 0 ? `, долг: ${result.user.creditDebt}` : ""}.`,
      },
      dedupeKey: `payment:${order.id}:refund`,
    });
  }
  return result;
}

export async function refundUnmatchedPayment(
  db: Db,
  input: SuccessfulStarPaymentInput,
) {
  const recorded = await recordUnmatchedStarPayment(db, input);
  if (recorded.payment.status === "refunded") {
    return { ok: false as const, refunded: true as const };
  }
  const result = await telegramApi<{ ok: boolean; result?: boolean; description?: string }>(
    "refundStarPayment",
    {
      user_id: Number(input.telegramUserId),
      telegram_payment_charge_id: input.telegramPaymentChargeId,
    },
  );
  if (result.ok && result.result === true) {
    await markUnmatchedPaymentRefunded(db, input.telegramPaymentChargeId);
    return { ok: false as const, refunded: true as const };
  }
  const error = result.description ?? "Telegram refund result is uncertain";
  await markUnmatchedPaymentRefundFailed(db, input.telegramPaymentChargeId, error);
  return { ok: false as const, refunded: false as const, error };
}

export async function requestAndFinalizeRefund(db: Db, order: PaymentOrder) {
  if (!order.telegramPaymentChargeId) throw new Error("order has no Telegram charge");
  const result = await telegramApi<{ ok: boolean; result?: boolean; description?: string }>(
    "refundStarPayment",
    {
      user_id: Number(order.telegramUserId),
      telegram_payment_charge_id: order.telegramPaymentChargeId,
    },
  );
  if (!result.ok || result.result !== true) {
    const error = result.description ?? "Telegram refund result is uncertain";
    await setPaymentOrderError(db, order.id, error);
    throw new Error(error);
  }
  return finalizeRefundAndNotify(db, order);
}

function paymentValidationMessage(code: PaymentValidationError): string {
  switch (code) {
    case "order_not_found":
      return "Заказ не найден.";
    case "product_unavailable":
      return "Пакет больше недоступен.";
    case "wrong_user":
      return "Этот заказ создан другим пользователем.";
    case "invalid_amount":
      return "Неверная сумма платежа.";
    case "expired":
      return "Срок действия заказа истёк.";
    case "already_processed":
      return "Заказ уже обработан.";
  }
}

export class PaymentError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
  ) {
    super(code);
  }
}
