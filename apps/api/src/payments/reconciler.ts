import { randomUUID } from "node:crypto";
import type { Db } from "@flumen/db";
import {
  expireCreatedPaymentOrders,
  getPaymentOrderByChargeId,
  listPaymentOrdersForReconciliation,
  listUnmatchedPaymentsForRefund,
  markUnmatchedPaymentRefundFailed,
  markUnmatchedPaymentRefunded,
} from "@flumen/db";
import { env } from "../env.js";
import { redis } from "../redis.js";
import { telegramApi } from "../telegram/client.js";
import {
  handleSuccessfulStarPayment,
  handleRefundedStarPayment,
  requestAndFinalizeRefund,
} from "./service.js";

const LEASE_KEY = "payments:reconciler:lease";

interface TelegramStarTransaction {
  id: string;
  date: number;
  amount: number;
  source?: {
    type?: string;
    transaction_type?: string;
    user?: { id: number };
    invoice_payload?: string;
  };
  receiver?: {
    type?: string;
    transaction_type?: string;
    user?: { id: number };
    invoice_payload?: string;
  };
}

export function startPaymentReconciler(db: Db, log: Pick<Console, "info" | "error">) {
  if (!env.paymentsEnabled) return () => undefined;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await reconcileStarPayments(db, log);
    } catch (error) {
      log.error("[payments] reconciliation failed", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(
    () => void run(),
    Math.max(30, env.paymentReconcileIntervalSeconds) * 1_000,
  );
  timer.unref();
  void run();
  return () => clearInterval(timer);
}

export async function reconcileStarPayments(
  db: Db,
  log: Pick<Console, "info" | "error"> = console,
) {
  const leaseToken = randomUUID();
  const acquired = await redis.set(LEASE_KEY, leaseToken, "EX", 9 * 60, "NX");
  if (acquired !== "OK") return { acquired: false as const };
  try {
    const transactions: TelegramStarTransaction[] = [];
    for (let offset = 0; offset < 500; offset += 100) {
      const response = await telegramApi<{
        ok: boolean;
        result?: { transactions?: TelegramStarTransaction[] };
        description?: string;
      }>("getStarTransactions", { offset, limit: 100 });
      if (!response.ok) throw new Error(response.description ?? "getStarTransactions failed");
      const page = response.result?.transactions ?? [];
      transactions.push(...page);
      if (page.length < 100) break;
    }
    const refundCharges = new Set<string>();
    const attemptedUnmatchedCharges = new Set<string>();

    for (const transaction of transactions) {
      const source = transaction.source;
      if (
        source?.type === "user" &&
        source.transaction_type === "invoice_payment" &&
        source?.user?.id &&
        source.invoice_payload
      ) {
        const handled = await handleSuccessfulStarPayment(db, {
          telegramUserId: String(source.user.id),
          telegramChatId: String(source.user.id),
          telegramPaymentChargeId: transaction.id,
          currency: "XTR",
          totalAmount: transaction.amount,
          invoicePayload: source.invoice_payload,
          occurredAt: new Date(transaction.date * 1_000),
        });
        if (!handled.ok) attemptedUnmatchedCharges.add(transaction.id);
      }
    }

    // Apply outgoing refunds after incoming payments so a missed payment and its
    // later refund can both be recovered in a single reconciliation pass.
    for (const transaction of transactions) {
      if (
        transaction.receiver?.type === "user" &&
        transaction.receiver.transaction_type === "invoice_payment"
      ) {
        refundCharges.add(transaction.id);
        await markUnmatchedPaymentRefunded(db, transaction.id);
        await handleRefundedStarPayment(db, transaction.id);
      }
    }

    const pendingOrders = await listPaymentOrdersForReconciliation(db);
    for (const order of pendingOrders) {
      if (
        order.status === "refund_pending" &&
        order.telegramPaymentChargeId &&
        refundCharges.has(order.telegramPaymentChargeId)
      ) {
        await handleRefundedStarPayment(db, order.telegramPaymentChargeId);
      } else if (order.status === "refund_pending") {
        try {
          await requestAndFinalizeRefund(db, order);
        } catch (error) {
          log.error(`[payments] refund remains pending for ${order.id}`, error);
        }
      }
    }

    await expireCreatedPaymentOrders(db);

    const unmatched = await listUnmatchedPaymentsForRefund(db);
    for (const payment of unmatched) {
      if (attemptedUnmatchedCharges.has(payment.telegramPaymentChargeId)) continue;
      const refund = await telegramApi<{
        ok: boolean;
        result?: boolean;
        description?: string;
      }>("refundStarPayment", {
        user_id: Number(payment.telegramUserId),
        telegram_payment_charge_id: payment.telegramPaymentChargeId,
      });
      if (refund.ok && refund.result === true) {
        await markUnmatchedPaymentRefunded(db, payment.telegramPaymentChargeId);
      } else {
        await markUnmatchedPaymentRefundFailed(
          db,
          payment.telegramPaymentChargeId,
          refund.description ?? "refund result is uncertain",
        );
      }
    }

    const knownCharges = new Set(
      pendingOrders.map((order) => order.telegramPaymentChargeId).filter(Boolean),
    );
    for (const transaction of transactions) {
      const charge = transaction.source?.type === "user" ? transaction.id : null;
      if (charge && !knownCharges.has(charge)) {
        const known = await getPaymentOrderByChargeId(db, charge);
        if (!known && !transaction.source?.invoice_payload) {
          log.error(`[payments] unknown Stars transaction ${transaction.id}`);
        }
      }
    }

    const balance = await telegramApi<{
      ok: boolean;
      result?: { amount?: number; nanostar_amount?: number };
      description?: string;
    }>("getMyStarBalance");
    if (!balance.ok) throw new Error(balance.description ?? "getMyStarBalance failed");
    log.info(`[payments] reconciliation complete; Star balance=${balance.result?.amount ?? "unknown"}`);
    return { acquired: true as const, transactions: transactions.length };
  } finally {
    await redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      LEASE_KEY,
      leaseToken,
    );
  }
}
