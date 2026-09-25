CREATE UNIQUE INDEX IF NOT EXISTS "credit_transactions_telegram_charge_unique"
  ON "credit_transactions" ("telegram_payment_charge_id")
  WHERE "telegram_payment_charge_id" IS NOT NULL;
