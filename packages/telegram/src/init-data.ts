import { createHmac, timingSafeEqual } from "node:crypto";

export interface TelegramWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}

export function verifyTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSeconds = 86400,
): { ok: true; user: TelegramWebAppUser } | { ok: false; reason: string } {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) {
    return { ok: false, reason: "missing hash" };
  }

  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData")
    .update(botToken)
    .digest();

  const computed = createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const computedBuffer = Buffer.from(computed, "hex");
  const hashBuffer = Buffer.from(hash, "hex");
  if (
    computedBuffer.length !== hashBuffer.length ||
    !timingSafeEqual(computedBuffer, hashBuffer)
  ) {
    return { ok: false, reason: "invalid hash" };
  }

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) {
    return { ok: false, reason: "invalid auth_date" };
  }
  if (Number.isFinite(authDate)) {
    const age = Math.floor(Date.now() / 1000) - authDate;
    if (age < -30 || age > maxAgeSeconds) {
      return { ok: false, reason: "expired" };
    }
  }

  const userRaw = params.get("user");
  if (!userRaw) {
    return { ok: false, reason: "missing user" };
  }

  try {
    const user = JSON.parse(userRaw) as TelegramWebAppUser;
    return { ok: true, user };
  } catch {
    return { ok: false, reason: "invalid user json" };
  }
}

export function parseTelegramUserFromUpdate(
  from: { id: number; first_name: string; last_name?: string; username?: string },
): TelegramWebAppUser {
  return {
    id: from.id,
    first_name: from.first_name,
    last_name: from.last_name,
    username: from.username,
  };
}
