import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  beginPaymentRefund,
  getPaymentBalance,
  getPaymentOrderForUser,
  type Db,
} from "@flumen/db";
import { authenticateTelegram } from "../auth.js";
import { env } from "../env.js";
import {
  createInvoiceLink,
  createStarOrder,
  PaymentError,
  publicStarCatalog,
  requestAndFinalizeRefund,
} from "../payments/service.js";

function authorizedAdmin(value: unknown): boolean {
  if (typeof value !== "string" || !env.paymentsAdminSecret) return false;
  const expected = Buffer.from(env.paymentsAdminSecret);
  const actual = Buffer.from(value);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function registerPaymentRoutes(app: FastifyInstance, db: Db) {
  app.get("/payments/catalog", async (request, reply) => {
    const user = await authenticateTelegram(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    const balance = await getPaymentBalance(db, user.id);
    return {
      enabled: env.paymentsEnabled,
      balance: balance?.agentCredits ?? 0,
      debt: balance?.creditDebt ?? 0,
      terms: { version: env.paymentsTermsVersion, url: env.paymentsTermsUrl },
      supportUrl: env.paymentsSupportUrl,
      packages: publicStarCatalog(),
    };
  });

  app.post<{
    Body: {
      productCode?: string;
      idempotencyKey?: string;
      acceptedTermsVersion?: string;
    };
  }>("/payments/orders", async (request, reply) => {
    const user = await authenticateTelegram(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    try {
      const result = await createStarOrder(db, {
        userId: user.id,
        telegramUserId: user.telegramId,
        telegramChatId: user.telegramId,
        productCode: request.body?.productCode ?? "",
        idempotencyKey:
          request.body?.idempotencyKey ??
          (typeof request.headers["idempotency-key"] === "string"
            ? request.headers["idempotency-key"]
            : ""),
        acceptedTermsVersion: request.body?.acceptedTermsVersion ?? "",
      });
      const invoiceUrl = await createInvoiceLink(result.order);
      return reply.code(result.duplicate ? 200 : 201).send({
        order: serializeOrder(result.order),
        invoiceUrl,
      });
    } catch (error) {
      if (error instanceof PaymentError) {
        return reply.code(error.statusCode).send({ error: error.code });
      }
      request.log.error(error, "failed to create Stars order");
      return reply.code(502).send({ error: "invoice_creation_failed" });
    }
  });

  app.get<{ Params: { orderId: string } }>(
    "/payments/orders/:orderId",
    async (request, reply) => {
      const user = await authenticateTelegram(request, db);
      if (!user) return reply.code(401).send({ error: "unauthorized" });
      const [order, balance] = await Promise.all([
        getPaymentOrderForUser(db, request.params.orderId, user.id),
        getPaymentBalance(db, user.id),
      ]);
      if (!order) return reply.code(404).send({ error: "not_found" });
      return {
        order: serializeOrder(order),
        balance: balance?.agentCredits ?? 0,
        debt: balance?.creditDebt ?? 0,
      };
    },
  );

  app.post<{ Params: { orderId: string } }>(
    "/internal/payments/:orderId/refund",
    async (request, reply) => {
      if (!authorizedAdmin(request.headers["x-payments-admin-secret"])) {
        return reply.code(403).send({ error: "forbidden" });
      }
      const started = await beginPaymentRefund(db, request.params.orderId);
      if (!started.ok) {
        const status = started.reason === "not_found" ? 404 : 409;
        return reply.code(status).send({ error: started.reason });
      }
      if (started.order.status === "refunded") {
        return { order: serializeOrder(started.order), duplicate: true };
      }
      try {
        const result = await requestAndFinalizeRefund(db, started.order);
        return { order: serializeOrder(result.order!), duplicate: result.duplicate };
      } catch (error) {
        request.log.error(error, "Stars refund is pending reconciliation");
        return reply.code(202).send({
          order: serializeOrder(started.order),
          status: "refund_pending",
        });
      }
    },
  );
}

function serializeOrder(order: {
  id: string;
  productCode: string;
  starsAmount: number;
  creditsAmount: number;
  status: string;
  termsVersion: string;
  expiresAt: Date;
  paidAt: Date | null;
  refundedAt: Date | null;
}) {
  return {
    id: order.id,
    productCode: order.productCode,
    stars: order.starsAmount,
    credits: order.creditsAmount,
    status: order.status,
    termsVersion: order.termsVersion,
    expiresAt: order.expiresAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
    refundedAt: order.refundedAt?.toISOString() ?? null,
  };
}
