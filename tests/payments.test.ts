import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  calculatePurchasedCredits,
  calculateRefundedCredits,
} from "../packages/shared/src/payments.js";

const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");

test("Stars migration creates orders, debt, ledger metadata and unmatched refunds", () => {
  const migration = readFileSync(
    join(repoRoot, "packages/db/drizzle/0007_telegram_stars_payments.sql"),
    "utf8",
  );
  assert.match(migration, /CREATE TABLE "payment_orders"/);
  assert.match(migration, /"credit_debt" integer DEFAULT 0 NOT NULL/);
  assert.match(migration, /credit_transactions_order_operation_unique/);
  assert.match(migration, /payment_orders_user_idempotency_unique/);
  assert.match(migration, /payment_orders_charge_unique/);
  assert.match(migration, /CREATE TABLE "unmatched_star_payments"/);
  assert.match(migration, /ALTER COLUMN "conversation_id" DROP NOT NULL/);
  assert.match(migration, /"telegram_chat_id" SET NOT NULL/);
});

test("legacy static Stars invoice protocol was removed", () => {
  const payment = readFileSync(
    join(repoRoot, "apps/api/src/payments/service.ts"),
    "utf8",
  );
  const updates = readFileSync(
    join(repoRoot, "apps/api/src/telegram/process-update.ts"),
    "utf8",
  );
  assert.doesNotMatch(payment, /STARS_CREDIT_PACK|STARS_PRICE|isValidCreditPayment/);
  assert.doesNotMatch(updates, /JSON\.stringify\(\{ type: "credits"/);
  assert.doesNotMatch(updates, /credits:buy/);
});

test("Mini App treats invoiceClosed only as a signal and polls the order", () => {
  const source = readFileSync(
    join(repoRoot, "apps/miniapp/src/components/Payments.tsx"),
    "utf8",
  );
  assert.match(source, /openInvoice\(data\.invoiceUrl/);
  assert.match(source, /status === "paid" \|\| status === "pending"/);
  assert.match(source, /pollOrder\(data\.order\.id/);
  assert.match(source, /fetch\(`\$\{apiUrl\}\/payments\/orders\/\$\{orderId\}`/);
});

test("production preflight requires payment policy settings only when enabled", () => {
  const source = readFileSync(
    join(repoRoot, "scripts/preflight-production.mjs"),
    "utf8",
  );
  assert.match(source, /values\.PAYMENTS_ENABLED === "1"/);
  for (const key of [
    "PAYMENTS_ADMIN_SECRET",
    "PAYMENTS_TERMS_URL",
    "PAYMENTS_TERMS_VERSION",
    "PAYMENTS_SUPPORT_URL",
  ]) {
    assert.match(source, new RegExp(key));
  }
});

test("reconciliation uses StarTransaction.id as Telegram charge id", () => {
  const source = readFileSync(
    join(repoRoot, "apps/api/src/payments/reconciler.ts"),
    "utf8",
  );
  assert.match(source, /telegramPaymentChargeId: transaction\.id/);
  assert.match(source, /handleRefundedStarPayment\(db, transaction\.id\)/);
  assert.doesNotMatch(source, /source\.telegram_payment_charge_id/);
});

test("refund clawback and future purchases settle debt deterministically", () => {
  assert.deepEqual(calculateRefundedCredits(80, 80), {
    balanceDebited: 80,
    debtAdded: 0,
    nextBalance: 0,
  });
  assert.deepEqual(calculateRefundedCredits(30, 80), {
    balanceDebited: 30,
    debtAdded: 50,
    nextBalance: 0,
  });
  assert.deepEqual(calculateRefundedCredits(0, 80), {
    balanceDebited: 0,
    debtAdded: 80,
    nextBalance: 0,
  });
  assert.deepEqual(calculatePurchasedCredits(50, 80), {
    debtSettled: 50,
    availableAdded: 30,
    nextDebt: 0,
  });
  assert.deepEqual(calculatePurchasedCredits(100, 80), {
    debtSettled: 80,
    availableAdded: 0,
    nextDebt: 20,
  });
});
