import type { Db } from "@flumen/db";
import {
  findOrCreateUserByTelegram,
  getPaymentBalance,
  setPaymentInvoiceMessageId,
} from "@flumen/db";
import {
  addCreditsKeyboard,
  paymentCatalogMessage,
  paymentPackagesKeyboard,
  paymentTermsKeyboard,
} from "@flumen/telegram";
import { env } from "../env.js";
import {
  createStarOrder,
  handleRefundedStarPayment,
  handleStarPreCheckout,
  handleSuccessfulStarPayment,
  invoiceFields,
  isStarProductCode,
  publicStarCatalog,
  STAR_PRODUCTS,
} from "../payments/service.js";
import { sendTelegram } from "./client.js";

interface PaymentMessage {
  chat: { id: number };
  from?: { id: number };
  successful_payment?: {
    telegram_payment_charge_id: string;
    provider_payment_charge_id?: string;
    total_amount: number;
    currency: string;
    invoice_payload: string;
  };
  refunded_payment?: {
    telegram_payment_charge_id: string;
  };
}

interface PaymentCallbackQuery {
  id: string;
  data?: string;
  message?: { chat: { id: number } };
  from: {
    id: number;
    first_name: string;
    username?: string;
  };
}

interface PreCheckoutQuery {
  id: string;
  from: { id: number };
  currency: string;
  total_amount: number;
  invoice_payload: string;
}

export async function handlePaymentPreCheckout(
  db: Db,
  query: PreCheckoutQuery,
): Promise<void> {
  const result = await handleStarPreCheckout(db, {
    payload: query.invoice_payload,
    telegramUserId: String(query.from.id),
    currency: query.currency,
    totalAmount: query.total_amount,
  });
  await sendTelegram("answerPreCheckoutQuery", {
    pre_checkout_query_id: query.id,
    ok: result.ok,
    ...(result.ok ? {} : { error_message: result.error }),
  });
}

export async function handlePaymentMessage(
  db: Db,
  message: PaymentMessage,
): Promise<boolean> {
  if (message.refunded_payment) {
    await handleRefundedStarPayment(
      db,
      message.refunded_payment.telegram_payment_charge_id,
    );
    return true;
  }
  if (!message.successful_payment || !message.from) return false;
  const payment = message.successful_payment;
  await handleSuccessfulStarPayment(db, {
    telegramUserId: String(message.from.id),
    telegramChatId: String(message.chat.id),
    telegramPaymentChargeId: payment.telegram_payment_charge_id,
    providerPaymentChargeId: payment.provider_payment_charge_id,
    currency: payment.currency,
    totalAmount: payment.total_amount,
    invoicePayload: payment.invoice_payload,
  });
  return true;
}

export async function handlePaymentCommand(
  db: Db,
  input: { command: string | null; userId: string; chatId: number },
): Promise<boolean> {
  if (input.command === "/buy") {
    await sendPaymentCatalog(db, input.userId, input.chatId);
    return true;
  }
  if (input.command === "/balance") {
    const balance = await getPaymentBalance(db, input.userId);
    await sendTelegram("sendMessage", {
      chat_id: input.chatId,
      text: paymentCatalogMessage(
        balance?.agentCredits ?? 0,
        balance?.creditDebt ?? 0,
      ),
      reply_markup: addCreditsKeyboard(),
    });
    return true;
  }
  if (input.command === "/terms") {
    await sendTelegram("sendMessage", {
      chat_id: input.chatId,
      text: env.paymentsTermsUrl
        ? `Условия оплаты (${env.paymentsTermsVersion}):\n${env.paymentsTermsUrl}`
        : "Условия оплаты временно недоступны.",
    });
    return true;
  }
  if (input.command === "/paysupport" || input.command === "/support") {
    await sendTelegram("sendMessage", {
      chat_id: input.chatId,
      text: env.paymentsSupportUrl
        ? `Поддержка по платежам:\n${env.paymentsSupportUrl}`
        : "Поддержка по платежам временно недоступна.",
    });
    return true;
  }
  return false;
}

export async function handlePaymentCallback(
  db: Db,
  query: PaymentCallbackQuery,
): Promise<boolean> {
  const chatId = query.message?.chat.id;
  if (!chatId || !query.data) return false;

  if (query.data === "payments:buy") {
    const actor = await findOrCreateUserByTelegram(db, String(query.from.id), {
      firstName: query.from.first_name,
      username: query.from.username,
    });
    await sendPaymentCatalog(db, actor.id, chatId);
    await sendTelegram("answerCallbackQuery", { callback_query_id: query.id });
    return true;
  }

  const paymentParts = query.data.split(":");
  if (paymentParts[0] !== "payment") return false;

  const step = paymentParts[1];
  const acceptedTermsVersion = step === "agree" ? paymentParts[2] ?? "" : "";
  const productCode = step === "agree"
    ? paymentParts[3] ?? ""
    : paymentParts[2] ?? "";
  if (!env.paymentsEnabled || !isStarProductCode(productCode)) {
    await sendTelegram("answerCallbackQuery", {
      callback_query_id: query.id,
      text: "Платежи временно недоступны.",
      show_alert: true,
    });
    return true;
  }
  if (step === "product") {
    const product = STAR_PRODUCTS[productCode];
    await sendTelegram("sendMessage", {
      chat_id: chatId,
      text: `${product.credits} кредитов за ${product.stars} ⭐.\n\nПеред оплатой ознакомьтесь с условиями (${env.paymentsTermsVersion}).`,
      reply_markup: paymentTermsKeyboard(
        productCode,
        env.paymentsTermsUrl,
        env.paymentsTermsVersion,
      ),
    });
    await sendTelegram("answerCallbackQuery", { callback_query_id: query.id });
    return true;
  }
  if (step === "agree") {
    const actor = await findOrCreateUserByTelegram(db, String(query.from.id), {
      firstName: query.from.first_name,
      username: query.from.username,
    });
    try {
      const { order, duplicate } = await createStarOrder(db, {
        userId: actor.id,
        telegramUserId: actor.telegramId,
        telegramChatId: String(chatId),
        productCode,
        idempotencyKey: `bot:${query.id}`,
        acceptedTermsVersion,
      });
      if (duplicate && order.invoiceMessageId) {
        await sendTelegram("answerCallbackQuery", {
          callback_query_id: query.id,
          text: "Счёт уже создан.",
        });
        return true;
      }
      const response = (await sendTelegram("sendInvoice", {
        chat_id: chatId,
        ...invoiceFields(order),
        start_parameter: order.id,
      })) as {
        ok?: boolean;
        result?: { message_id?: number };
        description?: string;
      };
      if (!response.ok) throw new Error(response.description ?? "Invoice failed");
      if (response.result?.message_id) {
        await setPaymentInvoiceMessageId(
          db,
          order.id,
          String(response.result.message_id),
        );
      }
      await sendTelegram("answerCallbackQuery", { callback_query_id: query.id });
    } catch (error) {
      console.error("[telegram] failed to create payment order", error);
      await sendTelegram("answerCallbackQuery", {
        callback_query_id: query.id,
        text: "Не удалось создать счёт. Попробуйте ещё раз.",
        show_alert: true,
      });
    }
    return true;
  }

  await sendTelegram("answerCallbackQuery", {
    callback_query_id: query.id,
    text: "Неизвестное действие оплаты.",
    show_alert: true,
  });
  return true;
}

async function sendPaymentCatalog(db: Db, userId: string, chatId: number) {
  const balance = await getPaymentBalance(db, userId);
  await sendTelegram("sendMessage", {
    chat_id: chatId,
    text: paymentCatalogMessage(
      balance?.agentCredits ?? 0,
      balance?.creditDebt ?? 0,
    ),
    reply_markup: env.paymentsEnabled
      ? paymentPackagesKeyboard(publicStarCatalog())
      : undefined,
  });
}
