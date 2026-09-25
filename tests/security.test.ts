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
  isValidCreditPayment,
  STARS_CREDIT_PACK,
  STARS_PRICE,
} from "../apps/api/src/telegram/payment.js";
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

test("Telegram Stars payload requires exact product, currency and price", () => {
  const payload = JSON.stringify({ type: "credits", amount: STARS_CREDIT_PACK });
  assert.equal(isValidCreditPayment(payload, "XTR", STARS_PRICE), true);
  assert.equal(isValidCreditPayment(payload, "USD", STARS_PRICE), false);
  assert.equal(isValidCreditPayment(payload, "XTR", STARS_PRICE + 1), false);
  assert.equal(isValidCreditPayment("{}", "XTR", STARS_PRICE), false);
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
