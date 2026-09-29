import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  hashInviteToken,
  newInviteToken,
  parseStartAppParam,
} from "../packages/shared/src/index.js";
import { verifyTelegramInitData } from "../packages/telegram/src/init-data.js";
import {
  isStarProductCode,
  STAR_PRODUCTS,
  validateOrderPayment,
} from "../packages/shared/src/payments.js";
import { isEmbeddableReleasePath } from "../apps/api/src/release-embed.js";

test("release artifacts allow miniapp iframe embed (not X-Frame-Options DENY)", () => {
  assert.equal(
    isEmbeddableReleasePath("/static/releases/rel_abc/index.html"),
    true,
  );
  assert.equal(isEmbeddableReleasePath("/games/catalog"), false);
  assert.equal(
    isEmbeddableReleasePath("/static/releases/rel_x/assets/app.js?v=1"),
    true,
  );
});

test("invite links parse and tokens are not stored in plaintext", () => {
  const token = newInviteToken();
  const gameId = "game_0123456789abcdef";
  assert.deepEqual(parseStartAppParam(`${gameId}_invite_${token}`), {
    type: "invite",
    gameId,
    inviteId: token,
  });
  assert.notEqual(hashInviteToken(token), token);
  assert.equal(hashInviteToken(token), hashInviteToken(token));
});

test("Telegram Stars catalog has fixed one-credit-per-Star products", () => {
  assert.deepEqual(
    Object.values(STAR_PRODUCTS).map((item) => [item.code, item.credits, item.stars]),
    [
      ["starter_80", 80, 80],
      ["creator_400", 400, 400],
      ["studio_800", 800, 800],
    ],
  );
  assert.equal(isStarProductCode("starter_80"), true);
  assert.equal(isStarProductCode("arbitrary_100"), false);
});

test("Telegram Stars order validation binds payer, currency and snapshot price", () => {
  const order = {
    id: "pay_test",
    userId: "usr_test",
    telegramUserId: "42",
    telegramChatId: "42",
    productCode: "starter_80",
    starsAmount: 80,
    creditsAmount: 80,
    status: "created",
    payloadToken: "pay_test",
    idempotencyKey: "idem",
    termsVersion: "v1",
    termsAcceptedAt: new Date(),
    invoiceMessageId: null,
    telegramPaymentChargeId: null,
    providerPaymentChargeId: null,
    expiresAt: new Date(Date.now() + 60_000),
    paidAt: null,
    refundedAt: null,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as const;
  assert.equal(
    validateOrderPayment(order, {
      telegramUserId: "42",
      currency: "XTR",
      totalAmount: 80,
    }).ok,
    true,
  );
  assert.deepEqual(
    validateOrderPayment(order, {
      telegramUserId: "7",
      currency: "XTR",
      totalAmount: 80,
    }),
    { ok: false, code: "wrong_user" },
  );
  assert.deepEqual(
    validateOrderPayment(order, {
      telegramUserId: "42",
      currency: "USD",
      totalAmount: 80,
    }),
    { ok: false, code: "invalid_amount" },
  );
  assert.equal(
    validateOrderPayment(order, {
      telegramUserId: "42",
      currency: "XTR",
      totalAmount: 81,
    }).ok,
    false,
  );
  assert.equal(
    validateOrderPayment(
      { ...order, expiresAt: new Date(Date.now() - 1) },
      { telegramUserId: "42", currency: "XTR", totalAmount: 80 },
    ).ok,
    false,
  );
  assert.equal(
    validateOrderPayment(
      { ...order, status: "paid" },
      { telegramUserId: "42", currency: "XTR", totalAmount: 80 },
    ).ok,
    false,
  );
});

test("Telegram initData verifies signature and rejects tampering", () => {
  const botToken = "123:test-token";
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: "test",
    user: JSON.stringify({ id: 42, first_name: "Test" }),
  });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  params.set(
    "hash",
    createHmac("sha256", secret).update(dataCheckString).digest("hex"),
  );

  assert.equal(verifyTelegramInitData(params.toString(), botToken).ok, true);
  params.set("user", JSON.stringify({ id: 7, first_name: "Attacker" }));
  assert.equal(verifyTelegramInitData(params.toString(), botToken).ok, false);
});
