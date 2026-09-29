export const STAR_PRODUCTS = {
  starter_80: { code: "starter_80", credits: 80, stars: 80, title: "Starter" },
  creator_400: { code: "creator_400", credits: 400, stars: 400, title: "Creator" },
  studio_800: { code: "studio_800", credits: 800, stars: 800, title: "Studio" },
} as const;

export type StarProductCode = keyof typeof STAR_PRODUCTS;

export function isStarProductCode(value: string): value is StarProductCode {
  return Object.hasOwn(STAR_PRODUCTS, value);
}

export function publicStarCatalog() {
  return Object.values(STAR_PRODUCTS).map(({ code, credits, stars, title }) => ({
    code,
    credits,
    stars,
    title,
  }));
}

export interface ValidatablePaymentOrder {
  telegramUserId: string;
  productCode: string;
  starsAmount: number;
  creditsAmount: number;
  status: string;
  expiresAt: Date;
}

export type PaymentValidationError =
  | "order_not_found"
  | "product_unavailable"
  | "wrong_user"
  | "invalid_amount"
  | "expired"
  | "already_processed";

export function validateOrderPayment(
  order: ValidatablePaymentOrder | undefined,
  input: {
    telegramUserId: string;
    currency: string;
    totalAmount: number;
    occurredAt?: Date;
  },
) {
  if (!order) return { ok: false as const, code: "order_not_found" as const };
  const product = isStarProductCode(order.productCode)
    ? STAR_PRODUCTS[order.productCode]
    : null;
  if (!product || product.stars !== order.starsAmount || product.credits !== order.creditsAmount) {
    return { ok: false as const, code: "product_unavailable" as const };
  }
  if (order.telegramUserId !== input.telegramUserId) {
    return { ok: false as const, code: "wrong_user" as const };
  }
  if (input.currency !== "XTR" || input.totalAmount !== order.starsAmount) {
    return { ok: false as const, code: "invalid_amount" as const };
  }
  if (
    order.status === "created" &&
    order.expiresAt.getTime() <= (input.occurredAt?.getTime() ?? Date.now())
  ) {
    return { ok: false as const, code: "expired" as const };
  }
  if (!["created", "precheckout_approved"].includes(order.status)) {
    return { ok: false as const, code: "already_processed" as const };
  }
  return { ok: true as const };
}

export function calculatePurchasedCredits(
  creditDebt: number,
  purchasedCredits: number,
) {
  const debtSettled = Math.min(Math.max(creditDebt, 0), purchasedCredits);
  return {
    debtSettled,
    availableAdded: purchasedCredits - debtSettled,
    nextDebt: Math.max(creditDebt - purchasedCredits, 0),
  };
}

export function calculateRefundedCredits(
  availableCredits: number,
  refundedCredits: number,
) {
  const balanceDebited = Math.min(Math.max(availableCredits, 0), refundedCredits);
  return {
    balanceDebited,
    debtAdded: refundedCredits - balanceDebited,
    nextBalance: Math.max(availableCredits - refundedCredits, 0),
  };
}
