export const STARS_CREDIT_PACK = 50;
export const STARS_PRICE = 100;

export function isValidCreditPayment(
  invoicePayload: string,
  currency: string,
  totalAmount: number,
): boolean {
  if (currency !== "XTR" || totalAmount !== STARS_PRICE) return false;
  try {
    const payload = JSON.parse(invoicePayload) as {
      type?: unknown;
      amount?: unknown;
    };
    return payload.type === "credits" && payload.amount === STARS_CREDIT_PACK;
  } catch {
    return false;
  }
}
