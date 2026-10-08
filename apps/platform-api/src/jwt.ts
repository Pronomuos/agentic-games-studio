import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "./env.js";

const ACCESS_TOKEN_EXPIRE_SEC = 60 * 60 * 24 * 7;

function base64Url(input: string | Buffer) {
  return Buffer.from(input).toString("base64url");
}

function sign(payload: Record<string, unknown>) {
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64Url(JSON.stringify(payload));
  const signature = createHmac("sha256", env.authSecret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${signature}`;
}

export function createAccessToken(email: string) {
  const exp = Math.floor(Date.now() / 1000) + ACCESS_TOKEN_EXPIRE_SEC;
  return sign({ sub: email.toLowerCase(), exp });
}

export function verifyAccessToken(token: string): { email: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const expected = createHmac("sha256", env.authSecret).update(`${header}.${body}`).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { sub?: string; exp?: number };
    if (!payload.sub || typeof payload.exp !== "number") return null;
    if (Math.floor(Date.now() / 1000) > payload.exp) return null;
    return { email: payload.sub.toLowerCase() };
  } catch {
    return null;
  }
}

export function bearerToken(request: { headers: { authorization?: string | string[] } }) {
  const raw = request.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  const match = /^Bearer\s+(.+)$/i.exec(header ?? "");
  return match?.[1] ?? null;
}
