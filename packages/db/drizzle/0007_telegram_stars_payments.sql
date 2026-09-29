CREATE TYPE "payment_order_status" AS ENUM (
  'created',
  'precheckout_approved',
  'paid',
  'refund_pending',
  'refunded',
  'expired',
  'failed'
);

ALTER TABLE "users" ADD COLUMN "credit_debt" integer DEFAULT 0 NOT NULL;
ALTER TABLE "users" ADD CONSTRAINT "users_credit_debt_nonnegative"
  CHECK ("credit_debt" >= 0);

CREATE TABLE "payment_orders" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "telegram_user_id" text NOT NULL,
  "telegram_chat_id" text NOT NULL,
  "product_code" text NOT NULL,
  "stars_amount" integer NOT NULL,
  "credits_amount" integer NOT NULL,
  "status" "payment_order_status" DEFAULT 'created' NOT NULL,
  "payload_token" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "terms_version" text NOT NULL,
  "terms_accepted_at" timestamptz NOT NULL,
  "invoice_message_id" text,
  "telegram_payment_charge_id" text,
  "provider_payment_charge_id" text,
  "expires_at" timestamptz NOT NULL,
  "paid_at" timestamptz,
  "refunded_at" timestamptz,
  "last_error" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "payment_orders_positive_amounts" CHECK (
    "stars_amount" > 0 AND "credits_amount" > 0
  )
);
CREATE UNIQUE INDEX "payment_orders_payload_unique" ON "payment_orders" ("payload_token");
CREATE UNIQUE INDEX "payment_orders_user_idempotency_unique" ON "payment_orders" ("user_id", "idempotency_key");
CREATE UNIQUE INDEX "payment_orders_charge_unique" ON "payment_orders" ("telegram_payment_charge_id");
CREATE INDEX "payment_orders_status_updated_idx" ON "payment_orders" ("status", "updated_at");

ALTER TABLE "credit_transactions" ADD COLUMN "payment_order_id" text REFERENCES "payment_orders"("id");
ALTER TABLE "credit_transactions" ADD COLUMN "operation_type" text DEFAULT 'legacy' NOT NULL;
ALTER TABLE "credit_transactions" ADD COLUMN "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL;
CREATE UNIQUE INDEX "credit_transactions_order_operation_unique"
  ON "credit_transactions" ("payment_order_id", "operation_type");

ALTER TABLE "telegram_outbox" ALTER COLUMN "conversation_id" DROP NOT NULL;
ALTER TABLE "telegram_outbox" ADD COLUMN "telegram_chat_id" text;
UPDATE "telegram_outbox" o
SET "telegram_chat_id" = c."telegram_chat_id"
FROM "conversations" c
WHERE c."id" = o."conversation_id";
ALTER TABLE "telegram_outbox" ALTER COLUMN "telegram_chat_id" SET NOT NULL;

CREATE TABLE "unmatched_star_payments" (
  "id" text PRIMARY KEY NOT NULL,
  "telegram_user_id" text NOT NULL,
  "telegram_chat_id" text NOT NULL,
  "telegram_payment_charge_id" text NOT NULL,
  "provider_payment_charge_id" text,
  "currency" text NOT NULL,
  "total_amount" integer NOT NULL,
  "invoice_payload" text NOT NULL,
  "status" text DEFAULT 'refund_pending' NOT NULL,
  "last_error" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "refunded_at" timestamptz,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "unmatched_star_payments_charge_unique"
  ON "unmatched_star_payments" ("telegram_payment_charge_id");
CREATE INDEX "unmatched_star_payments_status_idx"
  ON "unmatched_star_payments" ("status", "updated_at");
